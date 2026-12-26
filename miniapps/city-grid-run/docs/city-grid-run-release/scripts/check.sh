#!/usr/bin/env bash
# 城格跑小程序发版前静态校验
# 用法：bash docs/city-grid-run-release/scripts/check.sh
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
cd "$ROOT" || exit 1

echo "== 城格跑静态校验: $ROOT =="
FAIL=0
mark_fail() { echo "FAIL: $*"; FAIL=1; }

# 1. JSON 可解析
while IFS= read -r -d '' f; do
  python3 -c 'import json,sys; json.load(open(sys.argv[1], encoding="utf-8"))' "$f" 2>/dev/null \
    || mark_fail "JSON 解析失败: $f"
done < <(find . -type f -name '*.json' -not -path './node_modules/*' -not -path './miniprogram_npm/*' -print0)

# 2. app.json 页面四件套 + appid
if [ -f app.json ]; then
  python3 - <<'PY'
import json, os, sys
app = json.load(open('app.json', encoding='utf-8'))
ok = True
for page in app.get('pages', []):
    for ext in ('js', 'wxml', 'wxss', 'json'):
        f = page + '.' + ext
        if not os.path.exists(f):
            print('FAIL: 缺少页面文件: %s' % f)
            ok = False
sys.exit(0 if ok else 1)
PY
  [ $? -ne 0 ] && FAIL=1
  PC_APPID="$(python3 -c 'import json; print(json.load(open("project.config.json", encoding="utf-8")).get("appid",""))' 2>/dev/null)"
  [ -z "$PC_APPID" ] || [ "$PC_APPID" = "touristappid" ] && mark_fail "project.config.json 的 appid 无效: $PC_APPID"
  echo "appid: $PC_APPID"
else
  mark_fail "缺少 app.json"
fi

# 3. JS 语法
while IFS= read -r -d '' f; do
  node --check "$f" >/dev/null 2>&1 || mark_fail "JS 语法错误: $f"
done < <(find . -type f -name '*.js' -not -path './node_modules/*' -not -path './miniprogram_npm/*' -print0)

# 4. WXSS 括号平衡 + WXML 标签闭合
python3 - <<'PY'
import glob, re, sys
ok = True
for p in glob.glob('**/*.wxss', recursive=True):
    if p.startswith(('node_modules/', 'miniprogram_npm/')): continue
    s = open(p, encoding='utf-8').read()
    if s.count('{') != s.count('}'):
        print('FAIL: WXSS 括号不平衡: %s' % p); ok = False
for p in glob.glob('**/*.wxml', recursive=True):
    if p.startswith(('node_modules/', 'miniprogram_npm/')): continue
    s = re.sub(r'<!--.*?-->', '', open(p, encoding='utf-8').read(), flags=re.S)
    stack = []
    for m in re.finditer(r'<(/?)([a-zA-Z][\w-]*)([^>]*?)(/?)>', s, re.S):
        close, tag, attrs, selfclose = m.groups()
        if close:
            if not stack or stack[-1] != tag:
                print('FAIL: WXML 标签不匹配: %s </%s> (栈顶 %s)' % (p, tag, stack[-1] if stack else '空'))
                ok = False; break
            stack.pop()
        elif not selfclose:
            stack.append(tag)
    else:
        if stack:
            print('FAIL: WXML 未闭合标签: %s %s' % (p, stack)); ok = False
sys.exit(0 if ok else 1)
PY
[ $? -ne 0 ] && FAIL=1

if [ "$FAIL" -eq 0 ]; then
  echo "== 全部通过，可以打开预览 / 发布体验版 =="
else
  echo "== 存在校验失败，请先修复 =="
fi
exit "$FAIL"
