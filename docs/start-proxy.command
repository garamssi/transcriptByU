#!/bin/bash

echo -ne "\033]0;Claude Code Proxy Server\007"
cd "$(dirname "$0")/.." || exit 1
PORT="${PORT:-3456}"

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

finish() {
  echo ""
  echo "아무 키나 누르면 끝납니다."
  read -n 1 -s
  exit "$1"
}

if curl -s -m 3 "http://localhost:$PORT/health" | grep -q '"status":"ok"'; then
  echo "[OK] 프록시가 이미 실행 중입니다: http://localhost:$PORT"
  echo "     그대로 사용하시면 됩니다."
  finish 0
fi

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "[오류] 다른 프로그램이 $PORT 포트를 쓰고 있습니다. 종료한 뒤 다시 실행하세요."
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN
  finish 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[오류] Node.js 가 없습니다. https://nodejs.org 에서 LTS 를 설치한 뒤 다시 실행하세요."
  finish 1
fi

if ! command -v claude >/dev/null 2>&1; then
  echo "[오류] Claude Code 가 없습니다. 아래 명령으로 설치한 뒤 다시 실행하세요."
  echo "       npm install -g @anthropic-ai/claude-code"
  finish 1
fi

if ! claude auth status >/dev/null 2>&1; then
  echo "Claude 로그인이 필요합니다. 브라우저에서 로그인해 주세요."
  if ! claude auth login; then
    echo "[오류] 로그인하지 못했습니다. 다시 실행해 주세요."
    finish 1
  fi
fi

echo "========================================"
echo "  Claude Code 프록시 서버"
echo "  이 창을 닫으면 종료됩니다"
echo "========================================"
echo ""

node proxy-server/server.js
finish $?
