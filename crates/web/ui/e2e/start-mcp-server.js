const { fork } = require("node:child_process");
const path = require("node:path");

/** Starts `mock-mcp-server.js`: gives back its port, and its process for the test to stop. */
function startMockMcpServer(args = []) {
	return new Promise((resolve, reject) => {
		const child = fork(path.join(__dirname, "mock-mcp-server.js"), args, { silent: true });
		const timer = setTimeout(() => reject(new Error("Mock MCP server startup timeout")), 5000);
		const fail = (error) => {
			clearTimeout(timer);
			reject(error);
		};
		let output = "";
		child.stderr.on("data", (chunk) => process.stderr.write(`[mock-mcp-server] ${chunk}`));
		child.stdout.on("data", (chunk) => {
			output += chunk.toString();
			try {
				const { port } = JSON.parse(output.trim());
				clearTimeout(timer);
				resolve({ port, process: child });
			} catch {
				// Incomplete line.
			}
		});
		child.on("error", fail);
		child.on("exit", (code) => fail(new Error(`Mock MCP server exited with code ${code}`)));
	});
}

module.exports = { startMockMcpServer };
