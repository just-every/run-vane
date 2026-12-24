# Organization sign-in and authenticators

Every account has **Sign-in security** in its navigation. Set up an authenticator,
enter a six-digit code, and save the eight recovery codes shown once. A recovery
code replaces the authenticator once after primary sign-in. Enrollment uses a
160-bit random TOTP secret, SHA-1, six digits and thirty-second steps; the server
allows one step of skew, and consumes each successful step globally. Authentication
uses wall time, independently of analytics' local simulation clock. Five attempts
per account and per session in five-minute aligned windows bound guesses.

The owner can require single sign-on or an authenticator for every account,
including owners. The owner's current session must first demonstrate the method
being required. The requirement applies to existing sessions on their next request.
An account without an authenticator can reach only enrollment and sign-out;
an enrolled account must prove the factor in each new primary session. Private
account, dependency, setup, analytics and export doors share that fence. A bearer
API key whose custodian has not enrolled is refused while second steps are required.
Service webhooks retain their existing scoped credentials. New private browser
routes inherit the same fence before they ship.

These installation bindings stay private; configure them with the deployment's
secret entry door, never in source, URLs or browser configuration:

- `VANE_OIDC_PROVIDERS`: JSON array of Base `IdentityProviderConfig` objects.
  Google Workspace uses `id: "google", preset: "google"`; Microsoft Entra uses
  `id: "microsoft", preset: "microsoft"` with a tenant-specific `tenant` and an
  explicit server-owned `subjectEmails` map. Okta is also supported by Base.
  Supply the registered client id and its private key or client-secret method.
  Use the exact callback `/auth/oidc/<id>/callback` on the installation origin.
- `OIDC_TRANSACTION_SECRET`: an independent random secret of at least 32
  characters, distinct from `SESSION_SECRET`, for Base's sealed PKCE transactions.
- `VANE_SAML_CONFIG`: JSON object containing the exact IdP `issuer`, HTTPS
  `entryPoint`, PEM public signing certificate `idpCert`, and `subjects`, a map
  from NameID to an existing operator email. The public metadata is at
  `/auth/saml/metadata`; configure the ACS at `/auth/saml/callback`. Both the
  response and assertion must be signed by that certificate. Only solicited,
  browser-bound, one-use responses with the exact audience, recipient,
  destination, issuer, request id and live time bounds are admitted.

Enable the configured providers in Sign-in security before trying sign-in.
The existing linked Auth dependency remains available and uses Base's OIDC client.
Google and Entra OIDC use the vendored Base client with PKCE, nonce, state,
algorithm/issuer/audience validation and pinned discovery. Account admission always
uses Base's existing accounts, invitations, versions and sessions. No sign-in
creates an uninvited account. SAML accepts no email attribute as an association;
the installation owner supplies the NameID map. Sign-in attempts never modify it.

In the owner’s **Sign-in security** page, issue a SCIM credential for a configured
issuer. Copy it into the provisioning service once: Vane stores only a SHA-256
hash. Its service URL is `/scim/v2`; the credential opens only SCIM, never the
Stats API, event API, browser settings or owner recovery. Rotate it by issuing a
replacement for the same issuer, or revoke it. Both take effect on the next
request and are audited. Credentials are never included in analytics archives.

SCIM `POST /Users` requires `externalId` to be the provider’s stable OIDC subject
or SAML NameID. It creates a native Viewer with no site access and binds that
issuer and subject to the new person. It never finds or merges a person by email;
an address already in use or a subject belonging to someone else is refused.
Only the owner can grant site access afterwards through Team. Replaying the
same create returns the same resource and changes nothing. A changed subject or
email is not an update: resolve it through owner administration. Native accounts
created by an older unbound SCIM implementation are preserved without inferring
a federation binding from their email; an owner must review their identity.

`GET /Users` requires an exact `userName eq "…"` filter; it sees only this
credential’s issuer, and unfiltered directory enumeration is refused. `PATCH
/Users/<id>` with `replace active: false` (including the pathless object form),
or `DELETE /Users/<id>`, deactivates a provisioned non-owner and ends their
sessions, outstanding sign-in links, custodial API keys and push tokens by the
next request. Their sites go too, so an owner who lets them in again (**Team →
Removed people**) chooses the role and sites anew, and a restored backup does not
list them among the team members who wait for a new invitation.
The text `"False"` that some directories send counts as `false`; any other value is
refused. Repeated deactivation does not produce another mutation or audit
event. Someone whom the owner let in again is active for the directory too, which
can end their access again. A deactivated or owner-removed identity stays deactivated even if an old
create arrives later. SCIM never reactivates a person, raises a role, grants a
site, touches an owner or sends an invitation email.

## A lost authenticator

**You still have a recovery code.** Sign in as always and enter the code in place of
the six digits. Each code works once.

**You are not an owner.** Ask an owner. They open **Team**, choose **Lost authenticator:
reset second step** beside your name and confirm. Your sessions end, your old
authenticator and recovery codes stop working, and an email tells you where the
installation sends mail. Sign in again: you set up a new authenticator before
anything else opens.

**You are an owner who helps somebody.** Speak to the person first, so that you know who
asks. You need an authenticator of your own. You also need a proof of your own sign-in from the
last ten minutes: a sign-in just now, or the confirmation link that the page
emails you. Unless you entered a code in the last ten minutes, the page asks for one
from your own authenticator. An admin cannot do this for anybody. Stay in touch until the
person has set up the new authenticator: until then their email alone lets them in to do so.

Browser alerts of the person stop with a reset; they turn them on again in their new browser.
API keys and connected agents of the person are not part of a reset. They go on, except where
everybody needs an authenticator: there they are refused until the new one is set up. That
includes a site's events token that this person made. Events that a server or an app sends
meanwhile are lost unless it sends them again, so set up the new authenticator soon. If the
telephone or the codes may be in the wrong hands, revoke those keys and agents too.

**You are the only owner, and authenticator and codes are both gone.** This is the usual
case: the Team page invites no second owner, and an admin cannot help. The way in is the
computer that deployed this installation, or whoever set it up for you. Your email alone,
a browser that is still signed in, an owner key, an API key, an agent and the directory (SCIM)
cannot do this.

1. In the folder of this installation run `rer signin`, with `--environment <name>` when it
   is not `production`. It uses the Cloudflare credentials of the deployment and prints a
   link that works once, for fifteen minutes.

   Does Vane run on your own computer? Then run `rer dev --stop` and `rer preview`
   there, and open the `RER_OPEN` address that it prints.
2. Open the link, and confirm if Vane asks you to. Where it wants a code, choose **Lost your
   authenticator?**
3. Press **Reset my second step**. Set up the new authenticator and save the new recovery
   codes. Then your sites open as before.
4. On your own computer, go back to the usual start: `rer preview --stop`, then
   `rer dev --detach --idle-timeout 31536000`.

This ends your other sessions, and it changes nobody else and no requirement. If single
sign-on is required and the identity provider is down too, set up the new authenticator
first and then go on with the next section.

**For the owner's agent.** You can run step 1 when the owner asked for it and you hold the
credentials of the deployment. Give the link to the owner privately, on their own device,
and nowhere else: whoever opens it is signed in as the owner. The owner does steps 2 and 3
in their browser; do not ask for the setup key, a code or a recovery code. An API key and an
agent key get no answer from these pages. `rer signin` reads the record of the deployment in
`.rer/deploy/` and takes the credentials as `rer deploy` does; on a new computer put that
folder back from the [backup](../OPERATIONS.md#hosted-on-cloudflare) first. If only the
Cloudflare token is gone, the owner makes a new one for the same account at Cloudflare.

Both kinds of reset are in **Audit history** as **Reset a second step**, once each, with who did it
and for whom. A backup that is restored beside a later export keeps
them: the lost authenticator does not come back.

**Before you go back to release 0.1.57.** That release does not know a reset. Somebody who
was reset and has no new authenticator yet gets in there with their email alone, unless
everybody needs an authenticator. Wait until they have set it up. Requiring one for everybody
also closes that gap, but refuses the keys, events tokens and agents of everybody who has
none yet: [Go back to the release before](../OPERATIONS.md#go-back-to-the-release-before).

## Owner recovery during an identity-provider outage

Use `rer signin --environment <name>` with the credentials that deployed this
installation. This deployment-custody door creates a fifteen-minute, one-use
owner sign-in link; it stores only its hash and audits its consumption. Open the
link, confirm sign-in, then open `/auth/security/break-glass` (also linked from
the SSO hold page). Ordinary owner email links, existing sessions, members and
SCIM credentials cannot open this recovery door.

Confirm **Disable SSO for outage recovery**. If you enrolled an authenticator, its code or a recovery
code is still required for that session; the authenticator requirement is
preserved. This explicitly disables the installation’s SSO requirement and
records `security.break-glass` in the audit. Repair the provider, sign in through
it and explicitly require SSO again. A recovery link does not grant SCIM access
or change anybody’s site access. The deployment credential is the authority;
never send the link or credential to another person.

Authenticator secrets are sealed under the installation secret; recovery codes
are stored only as keyed hashes. Pending enrollment expires after ten minutes.
Analytics history archives and site transfers exclude all federation attempts,
authenticator credentials, factor proofs and installation security policy; they
preserve analytics without importing sign-in authority. Full installation custody
continues to use the installation's existing private archive controls.

TEAM-002 follows ct’s 22 October 12:30Z identity and recovery ruling. Fixture
issuers prove the implemented protocol and access behavior. It stays PARTIAL for two
reasons. An authenticator app with recovery codes is the only second step; passkeys
are not built. And no real Auth, Okta or Entra tenant has exercised SCIM: that needs
the administrator console of such a tenant, the named external dependency
`okta-scim-admin-console`, which the fixtures do not replace.
