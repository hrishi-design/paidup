# Sign-in setup

PaidUp's sign-in page offers four ways in. Email and password, and the email code, work out of the
box. Google and Apple each need a one-time setup in accounts only you can create. Until a
method is set up, its button explains that it isn't switched on yet, instead of failing.

All of these are settings in your Supabase project: **Authentication → Sign In / Providers**.

| Method | Cost | What you need |
| --- | --- | --- |
| Email + password | Free | Nothing |
| Email code | Free | Nothing (optional: show the code in the email, below) |
| Google | Free | A Google Cloud OAuth client |
| Apple | $99/year | An Apple Developer account |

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

## Why there's no phone sign-in

Every reliable way to send SMS codes in India costs money per message (Twilio, MSG91, Firebase), and
TRAI rules expect business OTPs to go through registered (DLT) senders. To keep PaidUp free to run,
it signs people in with email or Google instead, both of which cost nothing.
