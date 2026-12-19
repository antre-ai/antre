// Files picked with the system's dialog, or dropped on the page.

const { expect, test } = require("@playwright/test");
const { dragFiles, openGallery } = require("./helpers");

const file = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("text") });

test("a FileButton opens the picker, and gives the same file twice", async ({ page }) => {
	await openGallery(page, "actions");
	for (let round = 0; round < 2; round++) {
		const chooser = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "Add files" }).click();
		expect((await chooser).isMultiple()).toBe(true);
		await (await chooser).setFiles([file("notes.md"), file("plan.md")]);
		await expect(page.getByTestId("picked")).toHaveText("notes.md, plan.md");
		await page.getByLabel("Images", { exact: true }).setInputFiles(file("logo.png"));
		await expect(page.getByTestId("picked")).toHaveText("logo.png");
	}
	await expect(page.getByLabel("Folder", { exact: true })).toHaveJSProperty("webkitdirectory", true);
	// A hidden input is not a stop of the keyboard.
	await page.getByRole("button", { name: "Add files" }).focus();
	await page.keyboard.press("Tab");
	await expect(page.getByRole("button", { name: "Add a folder" })).toBeFocused();
});

test.describe("a drop zone", () => {
	test.beforeEach(({ page }) => openGallery(page, "fields"));

	test("takes a dropped file of its kind, and says why it refuses another", async ({ page }) => {
		const zone = page.getByRole("button", { name: /Drop an archive here/ }).first();
		await dragFiles(zone, "dragenter", ["photo.png"]);
		await expect(zone).toHaveClass(/is-over/);
		await dragFiles(zone, "drop", ["photo.png"]);
		await expect(zone).not.toHaveClass(/is-over/);
		await expect(page.getByRole("alert").filter({ hasText: "photo.png" })).toHaveText(
			"This kind of file is not accepted: photo.png. Accepted: .tar.gz,.tgz",
		);
		await dragFiles(zone, "drop", ["Backup.TAR.GZ", "other.tgz"]);
		await expect(page.getByRole("button", { name: /^Backup\.TAR\.GZ/ })).toBeVisible();
		await expect(page.getByText("photo.png")).toHaveCount(0);
	});

	test("opens the picker from the keyboard; busy or disabled, it takes nothing", async ({ page }) => {
		const chooser = page.waitForEvent("filechooser");
		await page
			.getByRole("button", { name: /Drop an archive here/ })
			.first()
			.focus();
		await page.keyboard.press("Enter");
		await (await chooser).setFiles(file("backup.tgz"));
		await expect(page.getByRole("button", { name: /^backup\.tgz/ })).toBeVisible();

		const busy = page.getByRole("button", { name: /Reading backup/ });
		await expect(busy).toHaveAttribute("aria-busy", "true");
		await dragFiles(busy, "dragenter", ["late.md"]);
		await expect(busy).not.toHaveClass(/is-over/);
		await dragFiles(busy, "drop", ["late.md"]);
		await expect(page.getByText("late.md")).toHaveCount(0);
	});
});

test("a drop area says what will happen while files are over it, then takes them", async ({ page }) => {
	await openGallery(page, "fields");
	const folder = page.getByTestId("folder");
	const message = page.getByText("Drop the files to add them to this folder");
	await dragFiles(folder, "dragenter", ["plan.md"]);
	await expect(message).toBeVisible();
	// Over a row of the folder: in the child, then out of the parent.
	await dragFiles(folder.getByText("notes.md"), "dragenter", ["plan.md"]);
	await dragFiles(folder, "dragleave", ["plan.md"]);
	await expect(message).toBeVisible();
	await dragFiles(folder.getByText("notes.md"), "dragleave", ["plan.md"]);
	await expect(message).toBeHidden();
	await dragFiles(folder, "dragenter", ["plan.md"]);
	await dragFiles(folder, "drop", ["plan.md", "budget.csv"]);
	await expect(message).toBeHidden();
	await expect(folder.getByRole("listitem")).toHaveText([
		"notes.md",
		"report.pdf",
		"logo.svg",
		"plan.md",
		"budget.csv",
	]);
});
