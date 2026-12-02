#!/usr/bin/env python3
"""Batch RuStore APK downloader. Requires Python 3.9+ and curl."""
import argparse
import json
import pathlib
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

API = "https://rustore-downloader.basil-as.workers.dev/api"


class TransferError(Exception):
    def __init__(self, code, status):
        self.code, self.status = code, status
        super().__init__(f"curl={code}, HTTP={status or 'unknown'}")


def transfer(url, target, data=None, resume=False):
    apk = target.suffix == ".part"
    args = ["curl", "-fL", "--proto", "=https", "--proto-redir", "=https",
            "--connect-timeout", "20", "--speed-limit", "1024", "--speed-time", "60",
            "--max-time", "1800" if apk else "180", "--write-out", "%{http_code}",
            "-o", str(target), "--progress-bar" if apk else "-sS"]
    if resume:
        args += ["-C", "-"]
    if data is not None:
        args += ["-H", "Content-Type: application/json", "-d", json.dumps(data)]
    result = subprocess.run(args + [url], stdout=subprocess.PIPE, text=True)
    if result.returncode:
        raise TransferError(result.returncode, int(result.stdout.strip() or "0"))


def pause(attempt, error):
    delay = min(120, (30 if getattr(error, "status", 0) == 429 else 3) * 2**attempt)
    delay += random.random()
    print(f"  Retry in {delay:.0f}s: {error}", flush=True)
    time.sleep(delay)


def request(api, path, data=None):
    with tempfile.TemporaryDirectory() as tmp:
        target = pathlib.Path(tmp) / "response.json"
        for attempt in range(4):
            try:
                transfer(api + path, target, data)
                obj = json.loads(target.read_text())
                if not isinstance(obj.get("body"), dict):
                    raise ValueError("API returned no body")
                return obj["body"]
            except (TransferError, ValueError) as error:
                if attempt == 3 or getattr(error, "status", 0) in (400, 401, 403, 404):
                    raise
                pause(attempt, error)


def valid(path, size):
    try:
        if not path.is_file() or (size and path.stat().st_size != size):
            return False
        with zipfile.ZipFile(path) as archive:
            return "AndroidManifest.xml" in archive.namelist() and archive.testzip() is None
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile):
        return False


def download(pkg, root, api):
    info = request(api, "/applicationData/overallInfo/" + pkg)
    data = dict(appId=info["appId"], firstInstall=True, mobileServices=["GMS", "HMS"],
                supportedAbis=["arm64-v8a", "armeabi-v7a", "x86_64", "x86"],
                screenDensity=640, supportedLocales=["ru_RU", "en_US"], sdkVersion=35,
                withoutSplits=False, signatureFingerprint=None)

    def links():
        return request(api, "/applicationData/v2/download-link", data)

    body = links()
    version = re.sub(r"[^a-zA-Z0-9._-]", "_", str(info.get("versionName") or body["versionCode"]))
    if version in ("", ".", ".."):
        raise ValueError("Invalid version")
    files = body["downloadUrls"]
    if not files:
        raise ValueError("No APK files")
    folder = root / pkg / version
    folder.mkdir(parents=True, exist_ok=True)
    for i, item in enumerate(files, 1):
        target = folder / (pkg + "-" + version + ("" if i == 1 else "-" + str(i)) + ".apk")
        size = int(item.get("size") or 0)
        if valid(target, size):
            print("  SKIP", target.name, flush=True)
            continue
        part = target.with_suffix(".apk.part")
        identity = part.with_suffix(".part.json")
        key = json.dumps([body.get("versionId"), body.get("versionCode"), item.get("hash") or item["url"], size])
        if not identity.exists() or identity.read_text() != key:
            part.unlink(missing_ok=True)
        identity.write_text(key)
        url = item["url"]
        for attempt in range(4):
            try:
                if not valid(part, size):
                    if part.exists() and (not size or part.stat().st_size >= size):
                        part.unlink()
                    print("  GET", target.name, flush=True)
                    transfer(url, part, resume=part.exists() and part.stat().st_size > 0)
                if not valid(part, size):
                    part.unlink(missing_ok=True)
                    raise ValueError("APK integrity check failed")
                part.replace(target)
                identity.unlink(missing_ok=True)
                break
            except (TransferError, ValueError) as error:
                if attempt == 3:
                    raise
                if getattr(error, "status", 0) == 416 or getattr(error, "code", 0) == 33:
                    part.unlink(missing_ok=True)
                pause(attempt, error)
                if getattr(error, "status", 0) in (401, 403, 404, 410):
                    fresh = links()
                    new = fresh["downloadUrls"]
                    fingerprint = lambda entries: [(e.get("hash") or e["url"], e.get("size")) for e in entries]
                    if (fresh.get("versionCode") != body.get("versionCode")
                            or fresh.get("versionId") != body.get("versionId")
                            or fingerprint(new) != fingerprint(files)):
                        raise ValueError("APK set changed; rerun package")
                    url = new[i-1]["url"]
                    part.unlink(missing_ok=True)
    print("  OK", pkg, flush=True)


def parse_packages(text):
    return [p for line in text.splitlines()
            for p in re.split(r"[\s,;]+", line.split("#", 1)[0].strip()) if p]


def main():
    parser = argparse.ArgumentParser(description="Batch RuStore APK downloader")
    parser.add_argument("packages", nargs="*", help="Android package IDs")
    parser.add_argument("-f", "--file", action="append", type=pathlib.Path, default=[],
                        help="Package list; whitespace, comma or semicolon separated; # comments")
    parser.add_argument("-o", "--output", type=pathlib.Path, default=pathlib.Path.cwd())
    parser.add_argument("--api", default=API, help="HTTPS API base URL")
    parser.add_argument("--failed", action="store_true", help="Retry packages from failed.txt")
    args = parser.parse_args()
    if not shutil.which("curl"):
        parser.error("curl is required")
    if not args.api.startswith("https://"):
        parser.error("API must use HTTPS")
    root = args.output.resolve()
    report = root / "failed.txt"
    packages = list(args.packages)
    try:
        for path in args.file:
            packages.extend(parse_packages(path.read_text(encoding="utf-8-sig")))
        if args.failed:
            packages.extend(parse_packages(report.read_text()))
        if not packages and not args.file and not args.failed:
            if sys.stdin.isatty():
                print("Paste package IDs, then press Enter on an empty line:", flush=True)
                while True:
                    try:
                        line = input()
                    except EOFError:
                        break
                    if not line.strip():
                        break
                    packages.extend(parse_packages(line))
            else:
                packages.extend(parse_packages(sys.stdin.read()))
    except OSError as error:
        parser.error(str(error))
    packages = list(dict.fromkeys(packages))
    if not packages:
        parser.error("No packages supplied")
    if any(not re.fullmatch(r"[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+", p) for p in packages):
        parser.error("Invalid package name")
    root.mkdir(parents=True, exist_ok=True)
    print(f"Output: {root} | Packages: {len(packages)}", flush=True)
    failed = []
    success = 0
    start = time.monotonic()

    def save(pending):
        tmp = report.with_suffix(".tmp")
        tmp.write_text("".join(p + "\n" for p in pending))
        tmp.replace(report)

    try:
        for i, pkg in enumerate(packages):
            save(failed + packages[i:])
            print(f"\n[{i+1}/{len(packages)}] {pkg}", flush=True)
            try:
                download(pkg, root, args.api.rstrip("/"))
                success += 1
            except (OSError, ValueError, KeyError, TypeError, TransferError) as error:
                print(f"  FAILED: {error}", flush=True)
                failed.append(pkg)
            save(failed + packages[i+1:])
            if i+1 < len(packages):
                time.sleep(2)
    except KeyboardInterrupt:
        print("\nInterrupted; use --failed to resume.")
        return 130
    print(f"\nSuccess: {success}/{len(packages)} | Failed: {len(failed)} | Elapsed: {time.monotonic()-start:.0f}s")
    if failed:
        print("Retry with --failed; list:", report)
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(main())
