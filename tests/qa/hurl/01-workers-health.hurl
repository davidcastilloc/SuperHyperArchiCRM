# Read-only Worker Health & Unauthenticated Blueprint Gate
GET {{base_url}}/api/health
HTTP 200
[Asserts]
duration < 1000

GET {{base_url}}/api/system/studio/blueprint
HTTP 401
