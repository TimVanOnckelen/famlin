import type { TextStyle, ViewStyle } from 'react-native'
import { colors } from '@/constants/colors'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'
import { elevation } from '../constants/elevation'
import { uiStyle } from '../constants/uiStyle'

// Styles shared by ProfileScreen and the profile sections split out of it
// (e.g. CalendarFeedSection), so a section card looks the same wherever it's
// rendered. Plain objects, spread into each file's own StyleSheet.create().
// Only imported from the lazily loaded authenticated screens, so `colors`
// already carries the server's branding when this module is evaluated.
export const profileSectionStyles = {
  // Social: like the feed, sections are full-width blocks (the theme's
  // `feedBlock` radius, 0 by default) with an 8px gap of page colour between.
  section: (uiStyle.current === 'social'
    ? { backgroundColor: colors.surface, borderRadius: radii.feedBlock, padding: 16, marginBottom: 8 }
    : {
        backgroundColor: colors.surface,
        borderRadius: radii.lg,
        padding: 16,
        marginBottom: 16,
        ...elevation.section,
      }) satisfies ViewStyle,
  sectionTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: colors.textMuted,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 14,
  } satisfies TextStyle,
  sectionDescription: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 19,
    color: colors.textBody,
    marginBottom: 12,
  } satisfies TextStyle,
  outlineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  } satisfies ViewStyle,
  outlineButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: colors.primary,
  } satisfies TextStyle,
  block: { gap: 10 } satisfies ViewStyle,
  // A read-only, selectable URL box (calendar feed, ntfy topic).
  url: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textTitle,
    padding: 12,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  } satisfies TextStyle,
  help: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  } satisfies TextStyle,
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  } satisfies ViewStyle,
  primaryButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: colors.white,
  } satisfies TextStyle,
  dangerButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: colors.danger,
  } satisfies TextStyle,
  disabled: { opacity: 0.6 } satisfies ViewStyle,
}
