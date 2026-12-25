'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { promisify } = require('node:util');

test('OAuth is optional and resolves existing MediaWiki IDs before email', async (t) => {
	const config = { url: 'http://localhost:4567' };
	let strategy;
	const db = {
		getObjectField: t.mock.fn(async () => '13'),
		deleteObjectField: t.mock.fn(),
	};
	const modules = {
		'./src/database': db,
		nconf: { get: key => config[key] },
		passport: { use(name, value) { strategy = value; } },
	};
	global.nodebb = { require: name => modules[name] };
	t.after(() => { delete global.nodebb; });
	const plugin = require('./library');
	assert.deepEqual(await plugin.strategy([]), []);
	config.oauth = { root: 'https://wiki.example/w', key: 'test', secret: 'test' };
	const [provider] = await plugin.strategy([]);
	assert.equal(provider.callbackURL, '/auth/wiki/callback');
	strategy._oauth.get = (url, token, secret, done) => {
		assert.ok(url.startsWith('https://wiki.example/w/api.php?'));
		done(null, JSON.stringify({ query: { userinfo: { id: 7, name: 'Example' } } }));
	};
	const profile = await promisify(strategy.userProfile.bind(strategy))('token', 'secret', {});
	assert.deepEqual(await promisify(strategy._verify)('token', 'secret', profile), { uid: 13 });
	assert.deepEqual(db.getObjectField.mock.calls[0].arguments, ['wikiId:uid', '7']);
	await plugin.remove({ userData: { wikiId: 7 } });
	assert.deepEqual(db.deleteObjectField.mock.calls[0].arguments, ['wikiId:uid', '7']);
});
