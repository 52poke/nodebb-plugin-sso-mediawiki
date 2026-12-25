'use strict';

const { Strategy } = require('passport-oauth1');
const passport = nodebb.require('passport');
const nconf = nodebb.require('nconf');
const db = nodebb.require('./src/database');
const user = nodebb.require('./src/user');
const name = nconf.get('oauth:name') || 'wiki';
const idField = name + 'Id';
const mapping = idField + ':uid';

async function login(profile) {
	let uid = await db.getObjectField(mapping, String(profile.id));
	if (!uid) {
		uid = profile.email && profile.emailauthenticated && await user.getUidByEmail(profile.email);
		if (!uid) {
			uid = await user.create({
				username: profile.name,
				email: profile.emailauthenticated ? profile.email : undefined,
			});
		}
		await user.setUserField(uid, idField, profile.id);
		await db.setObjectField(mapping, String(profile.id), uid);
	}
	return { uid: Number(uid) };
}

exports.strategy = async (strategies) => {
	const oauth = nconf.get('oauth');
	if (!oauth?.key || !oauth.secret || !oauth.root) {
		return strategies;
	}
	const root = oauth.root.replace(/\/?$/, '/');
	const endpoint = root + 'index.php?title=Special:OAuth/';
	const url = '/auth/' + name;
	const callbackURL = url + '/callback';
	const strategy = new Strategy({
		requestTokenURL: endpoint + 'initiate',
		accessTokenURL: endpoint + 'token',
		userAuthorizationURL: endpoint + 'authorize',
		consumerKey: oauth.key,
		consumerSecret: oauth.secret,
		callbackURL: nconf.get('url') + callbackURL,
	}, (token, secret, profile, done) => {
		login(profile).then(result => done(null, result), done);
	});
	strategy.userProfile = function (token, secret, params, done) {
		this._oauth.get(root + 'api.php?action=query&meta=userinfo&uiprop=email&format=json', token, secret, (err, body) => {
			if (err) {
				return done(err);
			}
			try {
				const profile = JSON.parse(body).query?.userinfo;
				if (!(profile?.id > 0)) {
					throw new Error('[[error:invalid-user]]');
				}
				done(null, profile);
			} catch (error) {
				done(error);
			}
		});
	};
	passport.use(name, strategy);
	return strategies.concat({ name, url, callbackURL, icon: 'fa-brands fa-wikipedia-w', checkState: false });
};

exports.remove = async ({ userData }) => {
	if (userData[idField]) {
		await db.deleteObjectField(mapping, String(userData[idField]));
	}
};
