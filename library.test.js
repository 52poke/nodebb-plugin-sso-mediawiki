'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { promisify } = require('node:util');

const req = { ip: '192.0.2.1' };
const account = { id: 7, name: 'Example', email: 'example@example.org' };

function setup(t) {
	const config = { url: 'https://forum.example' };
	let strategy;
	const user = {
		getUidByEmail: t.mock.fn(),
		setUserField: t.mock.fn(),
		createOrQueue: t.mock.fn(),
	};
	const db = {
		getObjectField: t.mock.fn(),
		setObjectField: t.mock.fn(),
		deleteObjectField: t.mock.fn(),
	};
	const modules = {
		'./src/database': db,
		'./src/user': user,
		nconf: { get: key => config[key] },
		passport: { use(name, value) { strategy = value; } },
	};
	global.nodebb = { require: key => modules[key] };
	t.after(() => {
		delete global.nodebb;
		delete require.cache[require.resolve('./library')];
	});
	const plugin = require('./library');
	async function enable() {
		config.oauth = { root: 'https://wiki.example/w', key: 'test', secret: 'test' };
		const [provider] = await plugin.getStrategy([]);
		return { provider, strategy };
	}
	return { plugin, enable, user, db };
}

function verify(strategy, profile) {
	return new Promise((resolve, reject) => {
		strategy._verify(req, 'token', 'secret', profile, (err, result, info) => {
			if (err) {
				return reject(err);
			}
			resolve({ result, info });
		});
	});
}

test('OAuth is optional and resolves existing MediaWiki IDs before email', async (t) => {
	const { plugin, enable, user, db } = setup(t);
	assert.deepEqual(await plugin.getStrategy([]), []);
	const { provider, strategy } = await enable();
	assert.equal(provider.callbackURL, '/auth/wiki/callback');
	assert.equal(strategy._callbackURL, 'https://forum.example/auth/wiki/callback');
	assert.equal(strategy._passReqToCallback, true);
	strategy._oauth.get = (url, token, secret, done) => {
		assert.ok(url.startsWith('https://wiki.example/w/api.php?'));
		done(null, JSON.stringify({ query: { userinfo: account } }));
	};
	db.getObjectField.mock.mockImplementation(async () => '13');
	const profile = await promisify(strategy.userProfile.bind(strategy))('token', 'secret', {});
	assert.deepEqual((await verify(strategy, profile)).result, { uid: 13 });
	assert.deepEqual(db.getObjectField.mock.calls[0].arguments, ['wikiId:uid', '7']);
	assert.equal(user.getUidByEmail.mock.callCount(), 0);
	await plugin.deleteUserData({ userData: { wikiId: 7 } });
	assert.deepEqual(db.deleteObjectField.mock.calls[0].arguments, ['wikiId:uid', '7']);
});

test('only a confirmed MediaWiki email links an existing account', async (t) => {
	const { plugin, user, db } = setup(t);
	const profile = plugin.parseUserReturn({ query: { userinfo: { ...account, emailauthenticated: '2020-01-01' } } });
	user.getUidByEmail.mock.mockImplementation(async () => 23);
	assert.deepEqual(await plugin.login(req, profile), { uid: 23 });
	assert.deepEqual(user.setUserField.mock.calls[0].arguments, [23, 'wikiId', '7']);
	assert.deepEqual(db.setObjectField.mock.calls[0].arguments, ['wikiId:uid', '7', 23]);
	assert.equal(user.createOrQueue.mock.callCount(), 0);
});

test('queued signups preserve the wiki ID through approval without logging in', async (t) => {
	const { plugin, enable, user, db } = setup(t);
	const { strategy } = await enable();
	user.createOrQueue.mock.mockImplementation(async () => ({ queued: true, message: 'pending' }));
	const profile = plugin.parseUserReturn({ query: { userinfo: account } });
	assert.deepEqual(await verify(strategy, profile), { result: false, info: { message: 'pending' } });
	assert.equal(user.getUidByEmail.mock.callCount(), 0);
	const [request, data, opts] = user.createOrQueue.mock.calls[0].arguments;
	assert.equal(request, req);
	assert.equal(data.username, 'Example');
	assert.equal(data.email, undefined);
	assert.equal(db.setObjectField.mock.callCount(), 0);
	const queued = { _opts: JSON.stringify(opts) };
	const { users } = await plugin.filterUserGetRegistrationQueue({ users: [queued, {}] });
	assert.equal(users[0].sso.name, 'wiki');
	assert.equal(users[1].sso, undefined);
	const created = await plugin.filterUserCreate({ user: {}, opts: JSON.parse(queued._opts) });
	assert.equal(created.user.wikiId, '7');
	await plugin.actionUserCreate({ user: { ...created.user, uid: 42 } });
	assert.deepEqual(db.setObjectField.mock.calls[0].arguments, ['wikiId:uid', '7', 42]);
});

test('immediate registration returns a uid and propagates registration failures', async (t) => {
	const { plugin, enable, user } = setup(t);
	const { strategy } = await enable();
	const profile = plugin.parseUserReturn({ query: { userinfo: account } });
	user.createOrQueue.mock.mockImplementation(async () => ({ queued: false, uid: 27 }));
	assert.deepEqual((await verify(strategy, profile)).result, { uid: 27 });
	user.createOrQueue.mock.mockImplementation(async () => { throw new Error('registration failed'); });
	await assert.rejects(verify(strategy, profile), /registration failed/);
});

test('invalid profiles, duplicate bindings and submitted wiki IDs cannot create mappings', async (t) => {
	const { plugin, db } = setup(t);
	assert.throws(() => plugin.parseUserReturn({ query: { userinfo: { id: 0 } } }), /invalid-user/);
	db.getObjectField.mock.mockImplementation(async () => 10);
	await assert.rejects(plugin.filterUserCreate({ user: {}, opts: { wikiId: '7' } }), /sso-multiple-association/);
	const created = await plugin.filterUserCreate({ user: {}, data: { wikiId: '7' }, opts: {} });
	await plugin.actionUserCreate(created);
	assert.equal(db.setObjectField.mock.callCount(), 0);
});
