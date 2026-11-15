"""Create local credentials without displaying them or replacing an existing .env."""

import os
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    path = ROOT / ".env"
    if path.exists():
        content = path.read_text()
        values = dict(
            (key.strip(), value.strip().strip("\"'"))
            for line in content.splitlines()
            if not line.lstrip().startswith("#") and "=" in line
            for key, _, value in [line.partition("=")]
        )
        if values.get("MINHAAI_ENV") == "local" and "MINHAAI_INGRESS_SECRET" not in values:
            if path.is_symlink():
                raise SystemExit(
                    "Configure MINHAAI_INGRESS_SECRET in the private environment file."
                )
            os.chmod(path, 0o600)
            with path.open("a") as stream:
                stream.write("\nMINHAAI_INGRESS_SECRET=" + secrets.token_urlsafe(48) + "\n")
        print("Existing environment values preserved; local ingress configuration is ready.")
        return
    template = (ROOT / ".env.example").read_text()
    content = template.replace("replace-with-generated-local-secret", secrets.token_urlsafe(64))
    content = content.replace("replace-with-generated-local-password", secrets.token_urlsafe(32))
    content = content.replace("replace-with-generated-ingress-secret", secrets.token_urlsafe(48))
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as stream:
        stream.write(content)
    print("Created private local .env. Credential values are not displayed.")


if __name__ == "__main__":
    main()
