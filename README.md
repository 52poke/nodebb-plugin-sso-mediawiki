# MediaWiki sign-in for NodeBB

This plugin adapts [NodeBB’s OAuth SSO plugin](https://github.com/julianlam/nodebb-plugin-sso-oauth) for MediaWiki OAuth 1.0a. It supports NodeBB 4.17.3 and later 4.x releases.

## Configuration

1. Enable [Extension:OAuth](https://www.mediawiki.org/wiki/Extension:OAuth) on the wiki.
2. Register an OAuth 1.0a consumer with the callback `https://YOUR_NODEBB_HOST/auth/wiki/callback`. Grant the consumer access to the user's email address if you want to link existing forum accounts by confirmed email.
3. Install and activate `nodebb-plugin-sso-mediawiki`. Add the consumer credentials and the wiki script directory to NodeBB’s private `config.json`.

```json
{
  "oauth": {
    "root": "https://wiki.example.org/w/",
    "key": "consumer key",
    "secret": "consumer secret"
  }
}
```

Rebuild NodeBB and restart it. The login and registration buttons stay hidden when any of these settings are missing.

## Account linking

The plugin checks the existing `wikiId:uid` mapping first. Only email addresses confirmed by MediaWiki can link to an existing forum account. New registrations follow NodeBB’s approval settings. An applicant waiting for approval can sign in after a moderator accepts the registration.

The optional `oauth.name` setting defaults to `wiki`. It determines both the callback path and the account mapping keys. Keep the existing value when upgrading.
