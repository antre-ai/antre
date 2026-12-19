const { navigateAndWait } = require("./helpers");
const { mockRpcs } = require("./mock-rpc");

/**
 * The settings page of the channels, with these channels on the server. What the page saves goes nowhere: the mock that
 * it gives back says what was asked, and `handlers` change the answers.
 */
async function openChannels(page, channels = [], handlers = {}) {
	const rpc = await mockRpcs(page, {
		"channels.status": { channels },
		"channels.senders.list": { senders: [] },
		"channels.add": {},
		"channels.update": {},
		"channels.remove": {},
		...handlers,
	});
	await navigateAndWait(page, "/settings/channels");
	return rpc;
}

module.exports = { openChannels };
