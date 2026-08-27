#!/bin/bash
cd "$(dirname "$0")"
PORT="${1:-8080}"
echo ""
echo "  RepoHarbor is starting..."
echo "  Open http://localhost:$PORT in your browser."
echo "  Press Ctrl+C to stop the server."
echo ""
./repoharbor-server --port "$PORT"
