// ── three.js scene of the 3D viewer (lazy chunk) ────────────
//
// Imported only when a model is shown, like Mermaid and KaTeX.

import {
	AmbientLight,
	Box3,
	type BufferGeometry,
	Color,
	DirectionalLight,
	type Group,
	HemisphereLight,
	LoadingManager,
	type Material,
	Mesh,
	MeshStandardMaterial,
	type Object3D,
	PerspectiveCamera,
	Scene,
	Sphere,
	Vector3,
	WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import type { ModelFormat } from "./formats";

export interface SceneOptions {
	canvas: HTMLCanvasElement;
	bytes: ArrayBuffer;
	format: ModelFormat;
	dark: boolean;
	/** Maps every URL a loader asks for (see `resolveResource`). */
	resolveUrl: (url: string) => string;
}

export interface ModelScene {
	resetView(): void;
	setWireframe(on: boolean): void;
	setDark(dark: boolean): void;
	resize(width: number, height: number): void;
	dispose(): void;
	/** Triangles in the model, for the status line. */
	triangles: number;
}

const BACKGROUND = { dark: 0x16181c, light: 0xf3f4f6 };

function materialsOf(root: Object3D): Material[] {
	const found = new Set<Material>();
	root.traverse((node) => {
		if (!(node instanceof Mesh)) return;
		for (const material of Array.isArray(node.material) ? node.material : [node.material]) found.add(material);
	});
	return [...found];
}

function triangleCount(root: Object3D): number {
	let total = 0;
	root.traverse((node) => {
		if (!(node instanceof Mesh)) return;
		const geometry = node.geometry as BufferGeometry;
		total += geometry.index ? geometry.index.count / 3 : (geometry.attributes.position?.count ?? 0) / 3;
	});
	return Math.round(total);
}

async function parse(options: SceneOptions, manager: LoadingManager): Promise<Object3D> {
	const { bytes, format } = options;
	switch (format) {
		case "glb":
		case "gltf": {
			const gltf = await new GLTFLoader(manager).parseAsync(bytes, "");
			return gltf.scene;
		}
		case "fbx":
			return new FBXLoader(manager).parse(bytes, "");
		case "obj":
			return new OBJLoader(manager).parse(new TextDecoder().decode(bytes)) as Group;
		case "stl": {
			const geometry = new STLLoader(manager).parse(bytes);
			geometry.computeVertexNormals();
			const material = new MeshStandardMaterial({
				color: geometry.hasAttribute("color") ? 0xffffff : 0x9aa4b2,
				vertexColors: geometry.hasAttribute("color"),
				metalness: 0.1,
				roughness: 0.6,
			});
			return new Mesh(geometry, material);
		}
	}
}

export async function createScene(options: SceneOptions): Promise<ModelScene> {
	const manager = new LoadingManager();
	manager.setURLModifier(options.resolveUrl);
	const model = await parse(options, manager);

	const renderer = new WebGLRenderer({ canvas: options.canvas, antialias: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	const scene = new Scene();
	scene.add(new HemisphereLight(0xffffff, 0x444444, 1.2));
	scene.add(new AmbientLight(0xffffff, 0.3));
	const sun = new DirectionalLight(0xffffff, 1.5);
	scene.add(sun);
	scene.add(model);

	const camera = new PerspectiveCamera(45, 1, 0.01, 1000);
	const controls = new OrbitControls(camera, options.canvas);
	controls.enableDamping = true;
	controls.screenSpacePanning = true;

	const bounds = new Box3().setFromObject(model);
	const sphere = bounds.isEmpty() ? new Sphere(new Vector3(), 1) : bounds.getBoundingSphere(new Sphere());
	const radius = sphere.radius || 1;

	/** Once the model has been turned or moved, a change of size leaves it where it is. */
	let isMoved = false;
	controls.addEventListener("start", () => (isMoved = true));

	const resetView = () => {
		isMoved = false;
		const halfHeight = (camera.fov * Math.PI) / 360;
		const halfWidth = Math.atan(Math.tan(halfHeight) * camera.aspect);
		const distance = radius / Math.sin(Math.min(halfHeight, halfWidth));
		camera.near = distance / 100;
		camera.far = distance * 100;
		camera.position.copy(sphere.center).add(new Vector3(0.6, 0.45, 1).normalize().multiplyScalar(distance));
		camera.updateProjectionMatrix();
		controls.target.copy(sphere.center);
		controls.update();
		sun.position.copy(camera.position);
	};

	const setDark = (dark: boolean) => {
		scene.background = new Color(dark ? BACKGROUND.dark : BACKGROUND.light);
	};

	let frame = 0;
	const loop = () => {
		frame = requestAnimationFrame(loop);
		controls.update();
		renderer.render(scene, camera);
	};

	setDark(options.dark);
	resetView();
	loop();

	return {
		triangles: triangleCount(model),
		resetView,
		setDark,
		setWireframe(on) {
			for (const material of materialsOf(model)) {
				if ("wireframe" in material) (material as MeshStandardMaterial).wireframe = on;
			}
		},
		resize(width, height) {
			if (width <= 0 || height <= 0) return;
			renderer.setSize(width, height, false);
			camera.aspect = width / height;
			camera.updateProjectionMatrix();
			if (!isMoved) resetView();
		},
		dispose() {
			cancelAnimationFrame(frame);
			controls.dispose();
			model.traverse((node) => {
				if (node instanceof Mesh) node.geometry.dispose();
			});
			for (const material of materialsOf(model)) material.dispose();
			renderer.dispose();
		},
	};
}
