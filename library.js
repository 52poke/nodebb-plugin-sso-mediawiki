'use strict';

const { Strategy } = require('passport-oauth1');
const passport = nodebb.require('passport');
const nconf = nodebb.require('nconf');
const User = nodebb.require('./src/user');
const db = nodebb.require('./src/database');

const OAuth = module.exports;
const name = nconf.get('oauth:name') || 'wiki';
const idField = `${name}Id`;
const mapping = `${idField}:uid`;
const icon = 'fa-brands fa-wikipedia-w';

OAuth.getStrategy = async function (strategies) {
	const oauth = nconf.get('oauth');
	if (!oauth?.key || !oauth.secret || !oauth.root) {
		return strategies;
	}

	const root = oauth.root.replace(/\/?$/, '/');
	const endpoint = `${root}index.php?title=Special:OAuth/`;
	const userRoute = `${root}api.php?action=query&meta=userinfo&uiprop=email&format=json`;
	const url = `/auth/${name}`;
	const callbackURL = `${url}/callback`;
	const strategy = new Strategy({
		requestTokenURL: `${endpoint}initiate`,
		accessTokenURL: `${endpoint}token`,
		userAuthorizationURL: `${endpoint}authorize`,
		consumerKey: oauth.key,
		consumerSecret: oauth.secret,
		callbackURL: nconf.get('url') + callbackURL,
		passReqToCallback: true,
	}, (req, token, secret, profile, done) => {
		OAuth.login(req, profile).then(({ queued, uid, message }) => {
			if (queued) {
				return done(null, false, { message });
			}
			done(null, { uid: Number(uid) });
		}, done);
	});

	strategy.userProfile = function (token, secret, params, done) {
		this._oauth.get(userRoute, token, secret, (err, body) => {
			if (err) {
				return done(err);
			}
			let profile;
			try {
				profile = OAuth.parseUserReturn(JSON.parse(body));
			} catch (error) {
				return done(error);
			}
			done(null, profile);
		});
	};
	passport.use(name, strategy);
	return strategies.concat({
		name,
		url,
		callbackURL,
		checkState: false,
		icon,
		icons: { normal: icon, square: icon },
		labels: { login: 'sso-mediawiki:login', register: 'sso-mediawiki:register' },
	});
};

OAuth.parseUserReturn = function (data) {
	const profile = data.query?.userinfo;
	if (!(profile?.id > 0) || !profile.name) {
		throw new Error('[[error:invalid-user]]');
	}
	return {
		id: String(profile.id),
		displayName: profile.name,
		email: profile.emailauthenticated ? profile.email : undefined,
		provider: name,
	};
};

OAuth.getUidByOAuthid = async id => db.getObjectField(mapping, id);

OAuth.login = async function (req, profile) {
	const uid = await OAuth.getUidByOAuthid(profile.id);
	if (uid) {
		return { uid };
	}

	const existing = profile.email && await User.getUidByEmail(profile.email);
	if (existing) {
		await Promise.all([
			User.setUserField(existing, idField, profile.id),
			db.setObjectField(mapping, profile.id, existing),
		]);
		return { uid: existing };
	}

	return await User.createOrQueue(req, {
		username: profile.displayName,
		email: profile.email,
	}, {
		[idField]: profile.id,
		emailVerification: 'send',
	});
};

OAuth.filterUserCreate = async function (hookData) {
	// NodeBB carries server-supplied options through approval separately from submitted registration fields.
	const id = hookData.opts?.[idField];
	if (id) {
		if (await OAuth.getUidByOAuthid(id)) {
			throw new Error('[[error:sso-multiple-association]]');
		}
		hookData.user[idField] = id;
	}
	return hookData;
};

OAuth.actionUserCreate = async function ({ user }) {
	if (user[idField]) {
		await db.setObjectField(mapping, user[idField], user.uid);
	}
};

OAuth.filterUserGetRegistrationQueue = async function (hookData) {
	for (const user of hookData.users) {
		if (JSON.parse(user._opts || '{}')[idField]) {
			user.sso = { icon, name };
		}
	}
	return hookData;
};

OAuth.deleteUserData = async function ({ userData }) {
	if (userData[idField]) {
		await db.deleteObjectField(mapping, String(userData[idField]));
	}
};
