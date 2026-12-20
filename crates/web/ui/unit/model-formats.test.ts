import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	BLOCKED_URL,
	directoryOf,
	findModelPaths,
	isModelPath,
	modelFormat,
	rawUrl,
	resolveResource,
} from "../src/model-viewer/formats";

describe("modelFormat", () => {
	test("knows the supported extensions, any case", () => {
		assert.equal(modelFormat("out/Robot.GLB"), "glb");
		assert.equal(modelFormat("scene.gltf"), "gltf");
		assert.equal(modelFormat("/abs/part.stl"), "stl");
		assert.equal(modelFormat("mesh.obj"), "obj");
		assert.equal(modelFormat("rig.fbx"), "fbx");
	});

	test("rejects other files and dot files", () => {
		assert.equal(modelFormat("README.md"), null);
		assert.equal(modelFormat(".glb"), null);
		assert.equal(modelFormat("glb"), null);
		assert.equal(isModelPath("model.glb.txt"), false);
	});
});

describe("findModelPaths", () => {
	test("finds paths in commands and prose", () => {
		assert.deepEqual(findModelPaths("python gen.py --out out/cube.glb && ls"), ["out/cube.glb"]);
		assert.deepEqual(findModelPaths("Saved `/tmp/ab/x.stl` and ./parts/gear.STL."), [
			"/tmp/ab/x.stl",
			"./parts/gear.STL",
		]);
		assert.deepEqual(findModelPaths('{"file_path":"/w/scene.gltf"}'), ["/w/scene.gltf"]);
	});

	test("skips URLs and repeats", () => {
		assert.deepEqual(findModelPaths("https://example.com/m.glb m.glb m.glb"), ["m.glb"]);
		assert.deepEqual(findModelPaths("nothing here.txt"), []);
	});
});

describe("resource URLs", () => {
	test("rawUrl encodes session and path", () => {
		assert.equal(rawUrl("main", "out/a b.glb"), "/api/workspace/raw?session=main&path=out%2Fa+b.glb");
	});

	test("directoryOf keeps the trailing slash", () => {
		assert.equal(directoryOf("a/b/c.gltf"), "a/b/");
		assert.equal(directoryOf("c.gltf"), "");
	});

	test("relative names resolve next to the model", () => {
		assert.equal(
			resolveResource("s", "models/car.gltf", "textures/paint.png"),
			rawUrl("s", "models/textures/paint.png"),
		);
		assert.equal(resolveResource("s", "models/car.gltf", "../shared/car.bin"), rawUrl("s", "shared/car.bin"));
		assert.equal(resolveResource("s", "/w/m/car.gltf", "car%20body.bin"), rawUrl("s", "/w/m/car body.bin"));
	});

	test("embedded data stays, everything that could leave is blocked", () => {
		assert.equal(
			resolveResource("s", "m.gltf", "data:application/octet-stream;base64,AAAA"),
			"data:application/octet-stream;base64,AAAA",
		);
		assert.equal(resolveResource("s", "m.gltf", "blob:http://x/1"), "blob:http://x/1");
		assert.equal(resolveResource("s", "m.gltf", "https://evil.test/t.png"), BLOCKED_URL);
		assert.equal(resolveResource("s", "m.gltf", "//evil.test/t.png"), BLOCKED_URL);
		assert.equal(resolveResource("s", "m.gltf", "file:///etc/passwd"), BLOCKED_URL);
		assert.equal(resolveResource("s", "m.gltf", "/etc/t.png"), BLOCKED_URL);
		assert.equal(resolveResource("s", "m.gltf", "../../t.png"), BLOCKED_URL);
		assert.equal(resolveResource("s", "m.gltf", "%E0%A4%A"), BLOCKED_URL);
	});
});
