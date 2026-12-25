"""HTTP サーバー。config の port で待ち受ける。"""
from http.server import BaseHTTPRequestHandler, HTTPServer

DEFAULT_PORT = 8080


def run(cfg):
    port = int(cfg.get("port", DEFAULT_PORT))
    server = HTTPServer(("localhost", port), BaseHTTPRequestHandler)
    print(f"listening on {port}")
    server.serve_forever()
