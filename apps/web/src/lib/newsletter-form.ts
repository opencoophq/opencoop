export type NewsletterFormError = 'emailEmpty' | 'emailInvalid' | 'consent';

// Same shape check the browser uses for type="email"; the API validates again.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Client-side checks for the newsletter form, in display order. */
export function validateNewsletterForm(input: {
  email: string;
  consent: boolean;
}): NewsletterFormError[] {
  const errors: NewsletterFormError[] = [];
  const email = input.email.trim();
  if (email === '') errors.push('emailEmpty');
  else if (!EMAIL.test(email)) errors.push('emailInvalid');
  if (!input.consent) errors.push('consent');
  return errors;
}
