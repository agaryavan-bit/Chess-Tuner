// Validation constants synced verbatim with firebase-blueprint.json
export const PROFILE_CONSTRAINTS = {
  fullNameMinLength: 2,
  fullNameMaxLength: 80,
  emailMinLength: 5,
  emailMaxLength: 254,
  emailPattern: /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/,
  passwordMinLength: 8,
  passwordMaxLength: 128,
} as const;

export interface PasswordRuleResult {
  id: string;
  label: string;
  met: boolean;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Enter password' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  rules: PasswordRuleResult[];
  isAcceptable: boolean;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateFullName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Please enter your full name.';
  }
  if (trimmed.length < PROFILE_CONSTRAINTS.fullNameMinLength) {
    return `Name must be at least ${PROFILE_CONSTRAINTS.fullNameMinLength} characters.`;
  }
  if (trimmed.length > PROFILE_CONSTRAINTS.fullNameMaxLength) {
    return `Name must be ${PROFILE_CONSTRAINTS.fullNameMaxLength} characters or fewer.`;
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const normalized = normalizeEmail(value);
  if (!normalized) {
    return 'Please enter your email address.';
  }
  if (
    normalized.length < PROFILE_CONSTRAINTS.emailMinLength ||
    normalized.length > PROFILE_CONSTRAINTS.emailMaxLength ||
    !PROFILE_CONSTRAINTS.emailPattern.test(normalized)
  ) {
    return 'Please enter a valid email address.';
  }
  return null;
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  const rules: PasswordRuleResult[] = [
    {
      id: 'length',
      label: `${PROFILE_CONSTRAINTS.passwordMinLength}+ characters`,
      met: password.length >= PROFILE_CONSTRAINTS.passwordMinLength,
    },
    {
      id: 'case',
      label: 'Upper & lowercase letters',
      met: /[a-z]/.test(password) && /[A-Z]/.test(password),
    },
    {
      id: 'number',
      label: 'At least one number',
      met: /\d/.test(password),
    },
    {
      id: 'symbol',
      label: 'At least one symbol',
      met: /[^A-Za-z0-9]/.test(password),
    },
  ];

  if (!password) {
    return {
      score: 0,
      label: 'Enter password',
      rules,
      isAcceptable: false,
    };
  }

  const metCount = rules.filter((r) => r.met).length;
  const lengthMet = rules[0].met;

  let score: 1 | 2 | 3 | 4 = 1;
  if (lengthMet && metCount >= 4) {
    score = 4;
  } else if (lengthMet && metCount === 3) {
    score = 3;
  } else if (lengthMet && metCount >= 2) {
    score = 2;
  } else {
    score = 1;
  }

  const labelMap: Record<1 | 2 | 3 | 4, PasswordStrength['label']> = {
    1: 'Weak',
    2: 'Fair',
    3: 'Good',
    4: 'Strong',
  };

  return {
    score,
    label: labelMap[score],
    rules,
    isAcceptable: lengthMet && metCount >= 3,
  };
}

export function validateLoginPassword(value: string): string | null {
  if (!value) {
    return 'Please enter your password.';
  }
  if (value.length > PROFILE_CONSTRAINTS.passwordMaxLength) {
    return 'Password is too long.';
  }
  return null;
}

export function validateSignupPassword(value: string): string | null {
  if (!value) {
    return 'Please create a password.';
  }
  if (value.length > PROFILE_CONSTRAINTS.passwordMaxLength) {
    return `Password must be ${PROFILE_CONSTRAINTS.passwordMaxLength} characters or fewer.`;
  }
  const strength = evaluatePasswordStrength(value);
  if (!strength.isAcceptable) {
    return 'Use 8+ characters with at least 3 of: upper/lower case, number, symbol.';
  }
  return null;
}

export function validateConfirmPassword(password: string, confirmPassword: string): string | null {
  if (!confirmPassword) {
    return 'Please confirm your password.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match.';
  }
  return null;
}
