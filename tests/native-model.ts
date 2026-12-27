// Local Responses fixture shared by isolated Codex integration tests.
// Run each test in its own process. Hold each response until the test releases it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

async function until(fn: () => unknown, label: string, timeout = 20000) {
  const t = Date.now();
  while (!(await fn())) {
    if (Date.now() - t > timeout) throw Error("Timed out: " + label);
    await wait(150);
  }
}
let pending: ServerResponse | undefined;
let sawOutput = false;
const model = createServer((req, res) => {
  if (inspectOutput) {
    let body = "";
    req.on("data", (chunk) => (body += chunk.toString()));
    req.on("end", () => {
      if (!body.startsWith("{")) return;
      const messages = JSON.parse(body).input;
      if (
        Array.isArray(messages) &&
        messages.some(
          (m) =>
            m.type === "function_call_output" &&
            typeof m.output === "string" &&
            m.output.includes("MW_APPROVAL_TEST"),
        )
      )
        sawOutput = true;
    });
  }
  req.resume();
  if (!req.url?.endsWith("/responses")) {
    res.writeHead(404).end();
    return;
  }
  pending = res;
});
function finish(approval = false) {
  assert.ok(pending);
  const id = "resp_" + randomUUID();
  const events = [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      item: approval
        ? {
            type: "function_call",
            name: "exec_command",
            call_id: "call_" + randomUUID(),
            arguments: JSON.stringify({
              cmd: "echo MW_APPROVAL_TEST",
              sandbox_permissions: "require_escalated",
              justification: "MultiWork harmless approval test",
            }),
          }
        : {
            type: "message",
            id: "msg_" + randomUUID(),
            role: "assistant",
            content: [{ type: "output_text", text: "MW_TEST_PASS" }],
          },
    },
    {
      type: "response.completed",
      response: {
        id,
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    },
  ];
  pending.writeHead(200, { "content-type": "text/event-stream" });
  pending.end(
    events
      .map((e) => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n")
      .join(""),
  );
  pending = undefined;
}
async function port(server: ReturnType<typeof createServer>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const a = server.address();
  assert.ok(a && typeof a === "object");
  return a.port;
}

let inspectOutput = false;
export async function configureModel(home: string, inspect = false) {
  inspectOutput = inspect;
  const serverPort = await port(model);
  writeFileSync(
    join(home, "config.toml"),
    `model="test"
model_provider="localtest"
sandbox_mode="read-only"
approval_policy="on-request"
check_for_update_on_startup=false
[model_providers.localtest]
name="Local test fixture"
base_url="http://127.0.0.1:${serverPort}/v1"
wire_api="responses"
requires_openai_auth=false
supports_websockets=false
[analytics]
enabled=false
`,
  );
}

export { until, pending, sawOutput, model, finish, port };
