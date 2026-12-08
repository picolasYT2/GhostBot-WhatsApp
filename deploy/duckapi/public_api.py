"""Expose the DuckAPI routes used by Ghost Bot."""
from starlette.responses import JSONResponse
from main import app as duckapi


async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        await duckapi(scope, receive, send)
        return
    if scope["type"] != "http":
        return

    route = (scope["method"], scope["path"])
    if route not in {
        ("GET", "/health"),
        ("GET", "/v1/models"),
        ("POST", "/v1/chat/completions"),
    }:
        await JSONResponse({"error": "Not found"}, status_code=404)(scope, receive, send)
        return
    await duckapi(scope, receive, send)
