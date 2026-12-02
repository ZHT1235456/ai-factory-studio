"""Collect installed dependency notices for the packaged offline settings page."""

import json, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    entries = {}

    def collect(name, directory, lic=""):
        if not directory.is_dir():
            return
        candidates = [
            p
            for p in directory.iterdir()
            if p.is_file()
            and p.name.lower().startswith(
                ("license", "licence", "copying", "notice", "ofl")
            )
            and p.suffix.lower() not in (".json", ".png", ".toml")
        ]
        texts = []
        for p in sorted(candidates, key=lambda x: x.name):
            if p.stat().st_size < 200000:
                texts.append(
                    p.read_text(encoding="utf8", errors="replace")
                    .replace("\r\n", "\n")
                    .strip()
                )
        notice = "\n\n".join(texts) or lic
        if notice:
            entries.setdefault(notice, []).append(name)

    packages = json.loads((ROOT / "package-lock.json").read_text(encoding="utf8"))[
        "packages"
    ]
    for folder, pkg in packages.items():
        if folder and not pkg.get("dev"):
            collect(
                "npm " + folder.split("node_modules/")[-1] + " " + pkg["version"],
                ROOT / folder,
                pkg.get("license", ""),
            )
    rust = json.loads(
        subprocess.check_output(
            [
                "cargo",
                "metadata",
                "--manifest-path",
                str(ROOT / "src-tauri/Cargo.toml"),
                "--locked",
                "--format-version",
                "1",
                "--filter-platform",
                "x86_64-pc-windows-msvc",
            ]
        )
    )
    for pkg in rust["packages"]:
        if pkg["source"]:
            collect(
                "Cargo " + pkg["name"] + " " + pkg["version"],
                Path(pkg["manifest_path"]).parent,
                pkg.get("license") or "",
            )
    result = [
        "AI Factory Studio / Third-party notices",
        "Component versions follow the production npm lockfile and the Windows Cargo dependency graph.",
    ]
    for content, names in sorted(entries.items(), key=lambda item: sorted(item[1])[0]):
        result.extend(["=" * 72, "\n".join(sorted(names)), content])
    (ROOT / "docs/licenses/third-party.txt").write_text(
        "\n\n".join(result) + "\n", encoding="utf8"
    )


if __name__ == "__main__":
    main()
