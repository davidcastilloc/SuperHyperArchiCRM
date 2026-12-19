# Parameterized MCP Guardrails & Studio CONFIG_KV Boundary Checks
# Requires: --variable base_url=... --variable mcp_token=...

# 1. Verify mcp.proposal_only intercepts write tools without executing direct mutation
POST {{base_url}}/mcp
Authorization: Bearer {{mcp_token}}
Content-Type: application/json
Accept: application/json, text/event-stream
X-SHAC-Proposal-Only: true
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "customers.parties.upsert",
    "arguments": {
      "name": "[QA-E2E] Hurl Guardrail Probe",
      "kind": "customer"
    }
  }
}
HTTP 200
[Asserts]
body contains "REQUIRES_HUMAN_APPROVAL"

# 2. Verify anti-recursion blocks automation.proposals.decide via MCP
POST {{base_url}}/mcp
Authorization: Bearer {{mcp_token}}
Content-Type: application/json
Accept: application/json, text/event-stream
X-SHAC-Proposal-Only: true
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "automation.proposals.decide",
    "arguments": {
      "proposalId": "prop_nonexistent",
      "decision": "approved"
    }
  }
}
HTTP 200
[Asserts]
body matches "(?i)(error|forbidden|blocked|not exposed|unknown tool|requires_human_approval)"

# 3. Verify Studio CONFIG_KV payload <= 128 KiB boundary rejects oversized payloads
POST {{base_url}}/api/system/studio/blueprint
Authorization: Bearer {{mcp_token}}
Content-Type: application/json
{
  "payload": {
    "notes": "{{oversized_135kb_payload}}"
  }
}
HTTP 400
