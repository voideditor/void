// Edit these two messages here. Supabase fills in the one-time code when it sends.
export const authEmails = {
  confirmation: email(
    "Confirm your Void email",
    "Enter this code in Void to confirm your email address.",
    "If you didn’t sign up for Void, you can ignore this email.",
  ),
  recovery: email(
    "Reset your Void password",
    "Enter this code in Void to choose a new password.",
    "If you didn’t request a reset, you can ignore this email. Your password hasn’t changed.",
  ),
};

function email(subject, instruction, footer) {
  const html = `<div lang="en" style="max-width:460px;margin:32px auto;font:16px/1.5 -apple-system,BlinkMacSystemFont,Arial,sans-serif">
  <h1 style="font-size:26px;line-height:1.2">${subject}</h1>
  <p>${instruction}</p>
  <p dir="ltr" style="margin:24px 0;font:600 30px/1.4 monospace;letter-spacing:3px">{{ .Token }}</p>
  <p>Keep this code private. Void will never ask you to share it.</p>
  <p style="font-size:14px;color:#666">${footer}</p>
</div>`;
  return { subject, html };
}
