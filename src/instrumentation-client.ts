import { initBotId } from "botid/client/core";

/**
 * Vercel BotID: attaches an invisible challenge to the requests below so the
 * server can reject scripted abuse (sign-in email floods, fake registrations,
 * password guessing) with `checkBotId()`. Server actions POST to the page
 * that renders the form, so each form's page is listed here.
 */
initBotId({
  protect: [
    { path: "/sign-in", method: "POST" },
    { path: "/register", method: "POST" },
    { path: "/auth/expired", method: "POST" },
    { path: "/admin-login", method: "POST" },
  ],
});
