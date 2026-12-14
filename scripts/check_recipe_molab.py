"""GET each gallery molab URL and fail unless it returns 200.

This does not run the notebook. Clarence runs molab by hand.
"""

from __future__ import annotations

import sys
import urllib.error
import urllib.request

from recipe_gallery import load_cards


def status_of(url: str) -> int:
    request = urllib.request.Request(url, headers={"User-Agent": "milume-recipe-check"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return int(response.status)
    except urllib.error.HTTPError as exc:
        return int(exc.code)


def main() -> int:
    failed = False
    for card in load_cards():
        code = status_of(card.molab_url)
        print(f"{card.slug}: {code} {card.molab_url}")
        if code != 200:
            failed = True
    if failed:
        print("check-recipe-molab: FAIL", file=sys.stderr)
        return 1
    print("check-recipe-molab: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
