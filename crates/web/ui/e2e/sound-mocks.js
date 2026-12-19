// The browser of the tests has neither a sound card nor a microphone.

/** Playing succeeds, or fails as the browser would when `refusal` names one of its errors. */
async function mockSound(page, refusal = null) {
	await page.addInitScript((name) => {
		HTMLMediaElement.prototype.play = () =>
			name ? Promise.reject(new DOMException("refused", name)) : Promise.resolve();
	}, refusal);
}

/** A microphone that hears a tone. `states` gives what became of each opening of it: "live" or "ended". */
async function fakeMicrophone(page) {
	await page.addInitScript(() => {
		window.__tracks = [];
		navigator.mediaDevices.getUserMedia = async () => {
			const context = new AudioContext();
			const oscillator = context.createOscillator();
			const destination = context.createMediaStreamDestination();
			oscillator.connect(destination);
			oscillator.start();
			window.__tracks.push(...destination.stream.getTracks());
			return destination.stream;
		};
	});
	return { states: () => page.evaluate(() => window.__tracks.map((track) => track.readyState)) };
}

/** A microphone that cannot be opened, for the reason that the browser names: "NotFoundError", "NotAllowedError"… */
async function refuseMicrophone(page, reason) {
	await page.addInitScript((name) => {
		navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("refused", name));
	}, reason);
}

module.exports = { fakeMicrophone, mockSound, refuseMicrophone };
