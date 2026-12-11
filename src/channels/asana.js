/** Asana: the client works in an Asana task; a message is a comment on it. */
export default {
  id: 'asana',
  label: 'Asana',
  noun: 'comment',
  to: 'thread',
  subject: false,
  place: 'task',
  ref: { pattern: /^https:\/\/app\.asana\.com\//i, hint: 'the Asana task URL (https://app.asana.com/...)' },
  format: {
    greeting: false,
    signoff: false,
    markup: 'asana',
    rules: [
      'A comment on the task, not an email: no greeting ("Hi Michelle"), no sign-off, no subject line, no footer.',
      'Lead with the point. Short paragraphs; lists as "- " lines. No headings or tables.',
      'Name a person with an @mention in Asana when they need to act, rather than addressing them by name.',
      'Never "reply to this email" or "send us a file by email": they answer on the task.',
    ],
  },
  skill: 'compose-asana',
};
