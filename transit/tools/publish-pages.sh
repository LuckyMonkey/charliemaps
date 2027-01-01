#!/usr/bin/env bash
# Put a built site on the gh-pages branch as a single commit (docs/STATIC-PAGES.md).
#   publish-pages.sh live|test SITE_FOLDER REPOSITORY [NOTE]
# live replaces everything except dev/. test replaces only dev/. Neither can change the other's files.
set -euo pipefail
target=$1 site=$(cd "$2" && pwd) repo=$3 note=${4:-by hand}
[ -f "$site/index.html" ] || { echo "no site in $site" >&2; exit 1; }
marked=no; [ -f "$site/testing.js" ] && marked=yes
case "$target/$marked" in live/no|test/yes) ;; *) echo "this build is not for '$target'" >&2; exit 1;; esac
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
git init -q -b gh-pages "$work"; cd "$work"
old=
if [ -n "$(git ls-remote "$repo" refs/heads/gh-pages)" ]; then
  git fetch -q --depth 1 "$repo" gh-pages; old=$(git rev-parse FETCH_HEAD); git read-tree "$old"
fi
tree() { GIT_INDEX_FILE="$work/.git/site-index" bash -c 'cd "$1" && git --git-dir="$2" --work-tree=. add -Af . && git --git-dir="$2" write-tree' _ "$site" "$work/.git"; }
new=$(tree)
if [ "$target" = live ]; then
  dev=; [ -z "$old" ] || dev=$(git rev-parse -q --verify "$old:dev" || true)
  git read-tree "$new"
  git rm -rq --cached --ignore-unmatch dev
  [ -z "$dev" ] || git read-tree --prefix=dev/ "$dev"
else
  [ -n "$old" ] || { echo "publish the live site first" >&2; exit 1; }
  git rm -rq --cached --ignore-unmatch dev
  git read-tree --prefix=dev/ "$new"
fi
commit=$(git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit-tree "$(git write-tree)" -m "Charlie Maps, $target, built from $note")
# refused if somebody else published meanwhile
git push -q --force-with-lease="refs/heads/gh-pages:$old" "$repo" "$commit:refs/heads/gh-pages"
echo "$target published: $commit"
