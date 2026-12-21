const { expect, test } = require("../base-test");
const { expectRpcOk, watchPageErrors } = require("../helpers");
const { bindProject, dock, openChat, openPaneFromMenu } = require("../side-panes-helpers");

/** A unit cube as ASCII STL: 12 triangles. */
function cubeStl() {
	const v = [
		[0, 0, 0],
		[1, 0, 0],
		[1, 1, 0],
		[0, 1, 0],
		[0, 0, 1],
		[1, 0, 1],
		[1, 1, 1],
		[0, 1, 1],
	];
	const faces = [
		[0, 2, 1],
		[0, 3, 2],
		[4, 5, 6],
		[4, 6, 7],
		[0, 1, 5],
		[0, 5, 4],
		[1, 2, 6],
		[1, 6, 5],
		[2, 3, 7],
		[2, 7, 6],
		[3, 0, 4],
		[3, 4, 7],
	];
	const body = faces
		.map(
			(face) =>
				`facet normal 0 0 0\nouter loop\n${face.map((index) => `vertex ${v[index].join(" ")}`).join("\n")}\nendloop\nendfacet`,
		)
		.join("\n");
	return `solid cube\n${body}\nendsolid cube\n`;
}

/** One triangle as glTF with its buffer in a separate file, and a texture on another host. */
function triangleGltf() {
	const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
	const gltf = {
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ mesh: 0 }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
		textures: [{ source: 0 }],
		images: [{ uri: "https://example.invalid/leak.png" }],
		buffers: [{ uri: "buffers/triangle.bin", byteLength: positions.length }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
	};
	return { gltf: JSON.stringify(gltf), bin: positions };
}

async function toolCall(page, runId, toolCallId, toolName, args, result) {
	const base = { sessionKey: "main", runId, toolCallId, toolName };
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { ...base, state: "tool_call_start", arguments: args },
	});
	await expectRpcOk(page, "system-event", {
		event: "chat",
		payload: { ...base, state: "tool_call_end", arguments: args, success: true, result },
	});
}

/** Colours at the middle of the picture, and all around it. */
async function coloursOf(page, canvas) {
	const picture = (await canvas.screenshot()).toString("base64");
	return page.evaluate(async (data) => {
		const image = new Image();
		image.src = `data:image/png;base64,${data}`;
		await image.decode();
		const { width, height } = image;
		const context = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d");
		context.drawImage(image, 0, 0);
		const { data: bytes } = context.getImageData(0, 0, width, height);
		const at = (x, y) => [...bytes.slice((y * width + x) * 4, (y * width + x) * 4 + 3)].join();
		const around = new Set();
		// The box of the viewer has round corners and a border.
		for (let y = 20; y < height - 20; y++) for (const x of [4, width - 5]) around.add(at(x, y));
		for (let x = 20; x < width - 20; x++) for (const y of [4, height - 5]) around.add(at(x, y));
		return { middle: at(Math.round(width / 2), Math.round(height / 2)), around: [...around] };
	}, picture);
}

test.describe("3D model previews", () => {
	let project = null;

	test.beforeEach(async ({ page }) => {
		await openChat(page);
	});

	test.afterEach(async () => {
		await project?.unbind();
		project = null;
	});

	test("the Files pane shows a model with reset and wireframe", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		project = await bindProject(page, { "out/cube.stl": cubeStl() });
		await openPaneFromMenu(page, "Files");
		const tree = dock(page).getByRole("list", { name: "Workspace files", exact: true });
		await tree.getByRole("button", { name: "out", exact: true }).click();
		await tree.getByRole("button", { name: "cube.stl", exact: true }).click();

		const viewer = dock(page).getByTestId("model-viewer");
		await expect(viewer).toHaveAttribute("data-state", "ready");
		await expect(viewer.getByText("12 triangles", { exact: true })).toBeVisible();
		const wireframe = viewer.getByRole("button", { name: "Wireframe", exact: true });
		await wireframe.click();
		await expect(wireframe).toHaveAttribute("aria-pressed", "true");
		await viewer.getByRole("button", { name: "Reset the view", exact: true }).click();
		await expect(page.getByTestId("file-source")).toHaveCount(0);
		expect(pageErrors).toEqual([]);
	});

	for (const [width, height] of [
		[1280, 800],
		[390, 844],
	]) {
		test(`a model is shown whole, ${width} x ${height}`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			project = await bindProject(page, { "cube.stl": cubeStl() });
			await openPaneFromMenu(page, "Files");
			await dock(page).getByRole("button", { name: "cube.stl", exact: true }).click();
			const viewer = dock(page).getByTestId("model-viewer");
			await expect(viewer).toHaveAttribute("data-state", "ready");
			const canvas = viewer.locator("canvas");
			const isWhole = async () => {
				const { middle, around } = await coloursOf(page, canvas);
				return around.length === 1 && around[0] !== middle;
			};
			await expect.poll(isWhole).toBe(true);
			// Left on the row of the file, the pointer would land on its actions button, whose tip shades the model.
			await canvas.hover();
			// A narrower pane takes the model back with it, until it is moved by hand.
			await page.setViewportSize({ width: width === 390 ? 320 : 1024, height });
			await expect.poll(isWhole).toBe(true);
			await canvas.hover();
			for (let turn = 0; turn < 12; turn++) await page.mouse.wheel(0, -400);
			await expect.poll(isWhole).toBe(false);
			await viewer.getByRole("button", { name: "Reset the view", exact: true }).click();
			await expect.poll(isWhole).toBe(true);
		});
	}

	test("glTF buffers load next to the model and other hosts are never contacted", async ({ page }) => {
		const { gltf, bin } = triangleGltf();
		project = await bindProject(page, { "scene.gltf": gltf, "buffers/triangle.bin": bin });
		const outside = [];
		page.on("request", (request) => {
			const url = new URL(request.url());
			if (!(["127.0.0.1", "localhost"].includes(url.hostname) || url.protocol.startsWith("data"))) {
				outside.push(request.url());
			}
		});
		await openPaneFromMenu(page, "Files");
		await dock(page).getByRole("button", { name: "scene.gltf", exact: true }).click();
		const viewer = dock(page).getByTestId("model-viewer");
		await expect(viewer).toHaveAttribute("data-state", "ready");
		await expect(viewer.getByText("1 triangle", { exact: true })).toBeVisible();
		expect(outside).toEqual([]);
	});

	test("a damaged model is not said to be a server that does not answer", async ({ page }) => {
		project = await bindProject(page, {
			"broken.gltf":
				'{"asset":{"version":"2.0"},"meshes":[{"primitives":[{}]}],"nodes":[{"mesh":0}],"scenes":[{"nodes":[0]}],"scene":0}',
		});
		await openPaneFromMenu(page, "Files");
		await dock(page).getByRole("button", { name: "broken.gltf", exact: true }).click();
		const viewer = dock(page).getByTestId("model-viewer");
		await expect(viewer).toHaveAttribute("data-state", "error");
		await expect(viewer).not.toContainText("Antre does not answer");
	});

	test("the raw route serves models only, from inside the workspace", async ({ page }) => {
		project = await bindProject(page, {
			"m.obj": "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
			"page.html": "<script></script>",
		});
		const ok = await page.request.get(`/api/workspace/raw?session=main&path=m.obj`);
		expect(ok.status()).toBe(200);
		expect(ok.headers()["x-content-type-options"]).toBe("nosniff");
		expect(ok.headers()["content-security-policy"]).toContain("sandbox");
		expect((await page.request.get("/api/workspace/raw?session=main&path=page.html")).status()).toBe(415);
		expect((await page.request.get("/api/workspace/raw?session=main&path=/etc/x.glb")).status()).toBe(403);
		expect((await page.request.get("/api/workspace/raw?session=main&path=../x.glb")).status()).toBe(404);
	});

	test("a model the agent produced gets a card in the chat", async ({ page }) => {
		const pageErrors = watchPageErrors(page);
		project = await bindProject(page, { "out/cube.stl": cubeStl() });
		await toolCall(
			page,
			"run-3d",
			"call-3d",
			"exec",
			{ command: "python gen.py --out out/cube.stl" },
			{ stdout: "wrote out/cube.stl\n", exit_code: 0 },
		);
		const card = page.getByTestId("model-card");
		await expect(card).toHaveCount(1);
		await expect(card.getByText("cube.stl", { exact: true })).toBeVisible();
		await card.getByRole("button", { name: /cube\.stl/ }).click();
		await expect(card.getByTestId("model-viewer")).toHaveAttribute("data-state", "ready");

		await card.getByRole("button", { name: "Open in Files", exact: true }).click();
		await expect(dock(page).getByRole("tab", { name: "Files", exact: true })).toHaveAttribute("aria-selected", "true");
		await expect(dock(page).getByTestId("model-viewer")).toHaveAttribute("data-state", "ready");
		expect(pageErrors).toEqual([]);
	});
});

test.describe("Device panes without devices", () => {
	test("the panes are not offered when the host has no emulator or desktop preview", async ({ page }) => {
		await openChat(page);
		if (!(await dock(page).isVisible())) await page.getByRole("button", { name: "Panes", exact: true }).click();
		await dock(page).getByRole("button", { name: "Open a pane", exact: true }).click();
		await expect(page.getByRole("menuitem", { name: /^Terminal/ })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: /^Emulators/ })).toHaveCount(0);
		await expect(page.getByRole("menuitem", { name: /^Desktop/ })).toHaveCount(0);
		await page.keyboard.press("Escape");
		const emulators = await page.request.get("/api/emulators/devices");
		if (emulators.ok()) expect((await emulators.json()).enabled).toBe(false);
	});
});
