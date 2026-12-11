/** Email: the client is written to by email, at the client contacts on the folio's CC list. */
export default {
  id: 'email',
  label: 'Email',
  noun: 'email',
  // Who a message goes to: "contacts" (the client CCs on the folio) or "thread" (the one place named by the ref).
  to: 'contacts',
  subject: true,
  place: null,
  ref: null,
  format: {
    greeting: true,
    signoff: true,
    markup: 'plain',
    rules: [
      'Write a whole email: a greeting by name, the message, and a sign-off as the person you act for.',
      'Put the subject line in `subject`, not in the text.',
      'Say how to answer when it matters ("reply to this email").',
    ],
  },
  skill: 'compose-email',
};
