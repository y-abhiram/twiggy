"""Default-port loopback MCP works without disabling DNS-rebinding protection."""


def test_default_port_loopback_hosts_are_allowed_and_untrusted_hosts_are_rejected(client, auth):
    headers = {**auth(), "Accept": "application/json, text/event-stream"}
    message = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "host-regression", "version": "1"},
        },
    }
    for host in ("127.0.0.1", "localhost"):
        response = client.post("/mcp", headers={**headers, "Host": host}, json=message)
        assert response.status_code == 200, response.text
        assert "result" in response.json()
    response = client.post("/mcp", headers={**headers, "Host": "untrusted.invalid"}, json=message)
    assert response.status_code == 421
