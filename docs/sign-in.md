# Sign-in setup

PaidUp's sign-in page offers five ways in. Email and password, and the email code, work out of the
box. Google, Apple and phone each need a one-time setup in accounts only you can create. Until a
method is set up, its button explains that it isn't switched on yet, instead of failing.

All of these are settings in your Supabase project: **Authentication → Sign In / Providers**.

| Method | Cost | What you need |
| --- | --- | --- |
| Email + password | Free | Nothing |
| Email code | Free | Nothing (optional: show the code in the email, below) |
| Google | Free | A Google Cloud OAuth client |
| Apple | $99/year | An Apple Developer account |
| Phone (SMS code) | Free | An Android phone with a SIM, and the free textbee app |

## Email code

Works as soon as the project exists. Supabase's built-in email is free but limited to a few emails an
hour and, on hosted projects, only to your own team's addresses. For real users, add your own SMTP
(Brevo's free plan sends 300 a day) under **Authentication → Emails → SMTP settings**.

By default the email carries only a one-time link, and email security scanners (Gmail included)
often open links automatically, which uses them up before the person can. So put the code in the
email. In **Authentication → Emails**, set both the **Magic link** and **Confirm signup** templates to:

Subject: `Your PaidUp sign-in code`

```html
<h2>Your PaidUp sign-in code</h2>
<p style="font-size:28px;letter-spacing:6px;font-family:monospace"><strong>{{ .Token }}</strong></p>
<p>Type this code on the PaidUp sign-in page. It works once and expires in an hour.</p>
<p>Or <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">sign in with this link</a>, in any browser.</p>
<p>If you didn't ask to sign in, ignore this email.</p>
```

The link goes to PaidUp's `/auth/confirm` page, which waits for a click, so scanners can't use it up.
Make sure **Authentication → URL Configuration → Site URL** is your app's address.

## Google

1. In Google Cloud Console, create an **OAuth client ID** (type: Web application).
2. Add the redirect URI Supabase shows on its Google provider page (`https://<project>.supabase.co/auth/v1/callback`).
3. Paste the client ID and secret into Supabase's Google provider and switch it on.
4. Under **Authentication → URL Configuration**, set the Site URL to your app's address and add
   `http://localhost:3000/**` (and your live address) to the redirect URLs.

Google sign-in also covers Android users; there is no separate "Google Play" sign-in.

## Apple

Needs an Apple Developer account. Create a Services ID and a Sign in with Apple key, then fill them
into Supabase's Apple provider. Supabase's Apple guide walks through each field.

## Phone, free

SMS gateways like Twilio, MSG91 and Firebase charge per message. PaidUp avoids that: Supabase's
**Send SMS hook** (available on the free plan) hands the code to PaidUp, which texts it from an
Android phone you own using **textbee** (open source). The SMS goes out from that phone's SIM, so it
uses the SIM plan's SMS allowance (most Indian plans include about 100 a day).

textbee's free cloud plan allows 50 SMS a day and 300 a month. Self-hosting textbee has no limits.

1. Install the textbee app on an Android phone (Android 7+, SIM with SMS), sign up at textbee.dev,
   and register the phone. Copy the API key (and the device id if you have more than one phone).
2. In Supabase: **Authentication → Sign In / Providers → Phone**, switch it on. You don't need to pick
   an SMS provider, because the hook replaces it.
3. **Authentication → Hooks → Send SMS hook → HTTPS**, URL `https://<your-app>/api/v1/hooks/send-sms`.
   Generate a secret.
4. Set `SEND_SMS_HOOK_SECRET`, `TEXTBEE_API_KEY` and (optionally) `TEXTBEE_DEVICE_ID` on your server.

The hook must be reachable from the internet, so phone sign-in works on the deployed app, not on
`localhost` (unless you use a tunnel). The endpoint checks Supabase's signature on every request.

For demos without real SMS, add **test phone numbers** with fixed codes on the Phone provider page.

Note: India's TRAI rules expect business OTP traffic to go through registered (DLT) senders. Sending
from a personal SIM is fine for a project or a small team; at real scale, move to a DLT-registered
provider.
