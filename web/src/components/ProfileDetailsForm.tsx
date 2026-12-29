import { FormField } from '@famlin/ui/common/form-field'
import { Input } from '@famlin/ui/input'
import { Button } from '@famlin/ui/button'
import { SectionCard } from '@famlin/ui/common/section-card'
import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useTranslation } from 'react-i18next'
import { updateMe, type User } from '@famlin/api-client'

export function ProfileDetailsForm({ user, onSaved }: { user: User; onSaved: (user: User) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [currentPassword, setCurrentPassword] = useState('')
  const mutation = useMutation({
    mutationFn: (details: { name: string; email: string; currentPassword?: string }) => updateMe(details),
    onSuccess: (updated) => {
      setName(updated.name)
      setEmail(updated.email)
      setCurrentPassword('')
      onSaved(updated)
    },
  })
  const emailChanged = email.trim().toLowerCase() !== user.email.toLowerCase()
  const changed = name.trim() !== user.name || emailChanged
  // The server only lets an account with a password change its address after
  // confirming that password (the address is the sign-in identity).
  const needsPassword = emailChanged && user.hasPassword
  const errorCode =
    isAxiosError(mutation.error) && mutation.error.response?.status === 403
      ? (mutation.error.response.data as { code?: string } | undefined)?.code
      : undefined
  const passwordRejected = errorCode === 'currentPasswordIncorrect' || errorCode === 'currentPasswordRequired'
  const error = mutation.isError
    ? t(
        passwordRejected
          ? errorCode === 'currentPasswordIncorrect'
            ? 'profile.emailChangePasswordWrong'
            : 'profile.emailChangePassword'
          : isAxiosError(mutation.error) && mutation.error.response?.status === 409
            ? 'profile.emailInUse'
            : 'profile.detailsFailed'
      )
    : null
  function submit(event: FormEvent) {
    event.preventDefault()
    if (changed && name.trim() && !mutation.isPending && (!needsPassword || currentPassword))
      mutation.mutate({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        ...(needsPassword ? { currentPassword } : {}),
      })
  }
  return (
    <section aria-labelledby="profile-details-title">
      <SectionCard title={<h2 id="profile-details-title">{t('profile.detailsTitle')}</h2>}>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <FormField htmlFor="ProfileDetailsForm-displayName" label={t('profile.displayName')}>
            <Input
              id="ProfileDetailsForm-displayName"
              name="name"
              autoComplete="name"
              value={name}
              maxLength={100}
              required
              disabled={mutation.isPending}
              onChange={(event) => {
                setName(event.target.value)
                mutation.reset()
              }}
            />
          </FormField>
          <FormField htmlFor="ProfileDetailsForm-emailAddress" label={t('profile.emailAddress')}>
            <Input
              id="ProfileDetailsForm-emailAddress"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              maxLength={254}
              required
              disabled={mutation.isPending}
              aria-invalid={
                error && isAxiosError(mutation.error) && mutation.error.response?.status === 409 ? true : undefined
              }
              onChange={(event) => {
                setEmail(event.target.value)
                mutation.reset()
              }}
            />
          </FormField>
          {needsPassword && (
            <FormField htmlFor="ProfileDetailsForm-currentPassword" label={t('profile.currentPassword')}>
              <Input
                id="ProfileDetailsForm-currentPassword"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                maxLength={200}
                required
                disabled={mutation.isPending}
                aria-invalid={passwordRejected ? true : undefined}
                aria-describedby="profile-details-password-hint"
                onChange={(event) => {
                  setCurrentPassword(event.target.value)
                  mutation.reset()
                }}
              />
            </FormField>
          )}
          {needsPassword && (
            <p className="field-hint" id="profile-details-password-hint">
              {t('profile.emailChangePassword')}
            </p>
          )}
          {error && (
            <p className="profile-error" role="alert">
              {error}
            </p>
          )}
          {mutation.isSuccess && (
            <p className="profile-password-success" role="status">
              {t('profile.detailsSaved')}
            </p>
          )}
          <Button
            type="submit"
            disabled={!changed || !name.trim() || mutation.isPending || (needsPassword && !currentPassword)}
          >
            {mutation.isPending ? t('common.loading') : t('profile.saveDetails')}
          </Button>
        </form>
      </SectionCard>
    </section>
  )
}
