// Minimal stdio MCP server for the Claude Code plugin E2E spec: one `echo` tool.
const readline = require("node:readline");

const lines = readline.createInterface({ input: process.stdin });

function reply(id, result) {
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

lines.on("line", (line) => {
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		return;
	}
	if (message.id === undefined) return;
	switch (message.method) {
		case "initialize":
			reply(message.id, {
				protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
				capabilities: { tools: {} },
				serverInfo: { name: "e2e-echo", version: "1.0.0" },
			});
			break;
		case "tools/list":
			reply(message.id, {
				tools: [
					{
						name: "echo",
						description: "Echo the text back",
						inputSchema: { type: "object", properties: { text: { type: "string" } } },
					},
				],
			});
			break;
		case "tools/call":
			reply(message.id, { content: [{ type: "text", text: message.params?.arguments?.text ?? "" }] });
			break;
		default:
			process.stdout.write(
				`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "not found" } })}\n`,
			);
	}
});
