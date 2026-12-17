<p align="center">
  <img src="./docs/logo.png" width="96" height="96" alt="LX-Uploader logo">
</p>

<h1 align="center">LX-Uploader</h1>

<p align="center">Monitor Liangxu Cloud <strong>Antigravity</strong> site gaps in Chrome, get notified, or preconfigure a one-shot automatic upload.</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <strong>v3.0.0</strong> · Chrome 120+ · Manifest V3 · 中文 / English · No build required
</p>

---

## Preview

<p align="center">
  <img src="./docs/workflow-en.png" width="100%" alt="LX-Uploader workflow">
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/preview-en.png" width="360" alt="Web intake popup">
      <br><sub><strong>Web intake</strong> — monitor sites and submit once</sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/api-en.png" width="360" alt="API intake popup">
      <br><sub><strong>API intake</strong> — connect Open API and bind batches</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="./docs/demo-en.png" width="360" alt="Demo mode popup">
      <br><sub><strong>Demo mode</strong> — try the flow with mock data and blocked submission</sub>
    </td>
  </tr>
</table>

## Features

- **Live site monitoring** — checks selected sites immediately on start, then every 5 seconds. A site must have a positive gap, allow intake and job creation, support the selected format, and have available slots when slot data is provided.
- **Flexible alerts** — desktop notifications (optional Chrome permission) and a 5-chime sound. New gaps alert immediately; ongoing gaps remind every 5 minutes per site. Reminders never reopen forms or submit accounts.
- **Web intake** — opens a new workbench tab, verifies the target site and empty account field, fills the account JSON, and tries to submit once.
- **API intake** — connects to the Liangxu Cloud Open API with an account or access token, binds intake batches, submits one job, and polls results every 5 seconds.
- **One-shot submission** — the same account is attempted only once. Multi-site matches use the list order from start time.
- **Local demo mode** — workbench demo and fully offline demo, both using fake data and blocking real submission.
- **Bilingual by design** — switch between 简体中文 and English anytime from the header. All labels, statuses, errors, notifications, and demo text follow the selected language.
- **Least-privilege permissions** — network access is limited to `agy.bykey.ai`; no cookies, clipboard, or arbitrary host access.

## How it works

1. **Load the extension** — load the unpacked folder in Chrome developer mode.
2. **Sign in** — open the [Liangxu Cloud workbench](https://agy.bykey.ai/#/accounts) and select **Antigravity**.
3. **Choose intake mode** — pick **Web intake** or **API intake**, then select target sites.
4. **Fill account JSON** — paste one account JSON, or connect the Open API and confirm intake batches.
5. **Monitor and submit once** — keep the popup open or closed; the task keeps running in the background and submits once when a matching gap appears.

## Installation

1. On the GitHub repository page, click **Code → Download ZIP** and extract it to a folder you plan to keep.
2. Open `chrome://extensions/` in Chrome and turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select the project root folder. You should see [manifest.json](./manifest.json) directly inside it. GitHub ZIP downloads are usually named `LX-Uploader-main`; local copies may be named `LX-Uploader`.
4. Pin **LX-Uploader** in the Chrome toolbar extensions menu, then click its icon to open the popup.

No build step or dependency installation is required. For a first try without signing in or entering an account, open **Demo → Offline demo** (or **Workbench demo**).

## Usage

### Choose an intake mode

| Goal | Setup | When a matching gap appears |
| --- | --- | --- |
| Get notified and act manually | Choose **Web intake**, leave account JSON empty, turn on **Desktop alerts** | Opens or switches to the workbench form for you to fill and submit |
| Auto-submit once via the web form | Choose **Web intake**, fill in one account JSON | Opens a new tab, checks the site and empty input, tries to submit once, then returns to normal monitoring |
| Auto-submit once via the API | Choose **API intake**, connect the Open API, confirm batches, fill in account JSON | Creates a job in the background, returns a job ID, and polls the intake result |

> [!IMPORTANT]
> Auto-submission sends the account email and refresh token (`refresh_token`, RT) to `agy.bykey.ai`. An RT can access the account continuously. Only use accounts you are authorized to manage, and start only after you trust the recipient and have verified the site and batch. If a matching gap already exists at start time, submission may happen immediately.

### Web intake

1. Sign in to the [Liangxu Cloud workbench](https://agy.bykey.ai/#/accounts) in the same Chrome profile that has the extension, and select **Antigravity**.
2. Open the extension, choose **Monitor → Web intake**, and check the target sites. Up to 4 sites are shown per page; **Select all** covers every page. The 「量序·氦」 site is excluded automatically.
3. To monitor only, leave the account JSON empty and click **Start monitoring**. Turn on **Desktop alerts** if you want reminders.
4. To auto-submit once, select sites that support **JSON · RT**, paste one account JSON into the shared field, and click **Start monitoring · submit once**. During normal monitoring you can also fill it in and click **Continue monitoring · submit once**.

When several sites match at once, the first one in the start-time list order is used. A given account is only attempted once. Stop the current task before changing sites or switching intake mode.

### API intake

1. Stay signed in to the workbench and switch to **API intake**. Click **Connect & load batches** to use your Liangxu Cloud account, or click **Use token** and paste an Open API access token.
2. Select sites and confirm the intake batch on the right of each site. The extension only preselects a batch when the mapping is explicit and unique. The delivery target depends on the template and batch; verify in the workbench if unsure.
3. Fill in the account JSON and click **Start monitoring · submit once**. The extension re-checks the batch, quota, and intake status right before sending.
4. After receiving a job ID, the extension polls the result every 5 seconds. **Stop polling** only ends local polling; a job already accepted by the platform keeps processing.

### Account JSON format

All sites share a single JSON object. Put `email` and `refresh_token` at the top level. The example below is intentionally invalid and is rejected by real intake.

```json
{
  "email": "demo@example.invalid",
  "refresh_token": "DEMO_ONLY_INVALID_RT"
}
```

The Open API access token is used to connect to the platform; the RT in the account JSON belongs to the account being uploaded. They serve different purposes. The input only checks data format; token validity is determined by the platform.

### Reading results

| Popup message | Progress | What to do next |
| --- | --- | --- |
| Simulated submission | Demo finished; no real account was submitted | Close the demo tab |
| Submit clicked | The web button was clicked; intake is not yet confirmed | Check the workbench receipt |
| Web accepted / submitted, awaiting intake | The platform received the job | In web mode check the workbench; in API mode wait for polling |
| Account added | A clear success result was received | No need to submit again |
| Result unknown / verification required | Available information is not enough to confirm the final result | Check the workbench record first to avoid duplicate submission. Use **Resume last job** when available |

## Multiple languages

Click the **EN / 中文** button in the popup header to switch instantly. The preference is saved locally in `chrome.storage.local` and persists across popup sessions. Switching updates:

- all static and dynamic popup labels, buttons, hints, and validation messages;
- status cards, error messages, API labels, and result titles;
- desktop notification titles and bodies;
- workbench demo overlay and offline demo copy.

The extension name and description shown by Chrome follow the browser's UI language through `_locales`.

## Monitoring, alerts & demo

- **Check frequency** — checks immediately after start, then normally every 5 seconds. Network issues, sleep, or platform rate limits may delay checks.
- **Ongoing reminders** — with desktop alerts enabled, web mode alerts immediately on a new matching gap. Each site is timed independently and reminds every 5 minutes while its gap stays open. Reminders due in the same check are merged. Repeats never reopen forms or submit accounts. A gap that closes and reopens alerts immediately again.
- **Sound** — desktop alerts are off by default; the first enable asks for notification permission. With sound enabled, each gap alert plays 5 chimes while intake results stay silent. Use **Test alert** to verify.
- **Workbench demo** — choose **Demo → Open intake dialog demo**. A new tab demonstrates site selection and form filling with fake data while blocking submission. If no slot is open, one mock gap is simulated. Live tasks keep running independently during the demo.
- **Runtime** — tasks keep running after the popup closes. Exiting Chrome, disabling, or reloading the extension ends the current session. Check unfinished tasks before updating and keep your original data safe.

## Data & permissions

**Keep draft** is enabled by default. The textarea draft only lives in the current extension session. Unchecking removes the draft and keeps it off for this session. **Clear** only removes the input and draft; stop a running task separately. Opening the popup or restoring a draft never submits by itself.

**Auto-renew** is off by default. When connecting with a Liangxu Cloud username and password and enabling auto-renew, login details are kept in the current extension session. Stopping monitoring, closing the popup, or switching back to web mode does not disable renewal. **Disable renewal** clears the stored password; **Disconnect** also clears the API token. A manually pasted token must be provided again after expiry.

| Permission | Purpose |
| --- | --- |
| `https://agy.bykey.ai/*`, `scripting` | Query sites, call the Liangxu Cloud Open API, locate and fill the workbench form |
| `storage` | Save tasks, drafts, and authorization state for the session; remember sound preference locally |
| `alarms` | Check tasks and renewal time when the background worker resumes |
| `offscreen` | Play local chime sound after the popup closes |
| `notifications` (optional) | Send desktop notifications |

## FAQ

**Chrome says the manifest file is missing when loading the extension.**

If extraction created nested folders with the same name, open the inner folder that directly contains `manifest.json`, `popup.html`, and `worker.mjs`. Keep that directory in place after loading.

**Why do selected sites and matching sites differ?**

The selected count includes every checked site. The matching count only includes sites that support the required intake format. Even with a format match, sites still need an open gap, available slots, and an accepting status.

**What if API connection returns 401 or 403?**

**Check connection** sends an anonymous request; a 401 means the endpoint requires authentication. If token fetch returns 403, open the workbench in the same Chrome profile and complete verification as prompted. If loading batches is rejected, check Open API permissions. Avoid repeated login attempts.

**Chrome accepted the notification but no banner appears.**

Click **Test alert** and check that Chrome notifications are allowed by the operating system and that Focus / Do Not Disturb mode is off.

**How do I update?**

Stop monitoring after checking task state. Copy the new files over the old extension directory, replacing same-named files, then click **Reload** on `chrome://extensions/`. Reloading clears session drafts, API authorization, and local job IDs.

## Feedback

When reporting an issue, include the extension version, Chrome version, intake mode, steps to reproduce, and redacted messages. Never share account JSON, email addresses, passwords, tokens, or cookies in code, issues, logs, or screenshots.
