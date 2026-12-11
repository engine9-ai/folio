/** Slack: the client talks in a Slack channel or thread; a message is a Slack message there. */
export default {
  id: 'slack',
  label: 'Slack',
  noun: 'message',
  to: 'thread',
  subject: false,
  place: 'thread',
  ref: { pattern: /^https:\/\/[a-z0-9-]+\.slack\.com\//i, hint: 'the link to the Slack channel or thread (https://<workspace>.slack.com/...)' },
  format: {
    greeting: false,
    signoff: false,
    markup: 'slack',
    rules: [
      'A chat message: no subject, no sign-off, no footer. A greeting is at most "@name" when someone must act.',
      'Short: a few lines, the ask first. Use *bold* and "- " lists sparingly; no headings or tables.',
      'Split long updates: the point in the message, the detail in a thread reply or a linked page.',
    ],
  },
  skill: 'compose-slack',
};
