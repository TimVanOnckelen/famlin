import React, { useEffect, useRef, useState } from 'react'
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import * as SplashScreen from 'expo-splash-screen'
import { useFonts, Nunito_900Black } from '@expo-google-fonts/nunito'
import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'

// The animated half of the splash screen. The native splash (expo-splash-
// screen in app.config.js) can only show one static image, so this overlay
// takes over from it pixel-for-pixel — same background, same logo, same
// 250pt width, centred — then shrinks the logo while a scatter of polaroid
// "family photos" flies out from behind it, the wordmark slides in and three
// dots breathe until the app is ready. Then it all drifts apart and fades.
//
// Loaded by BrandedRoot BEFORE the cached theme/brand is applied, so these
// captures are the default Famlin palette and font — deliberately: the
// native splash before it isn't themeable either, so the two always match.
const BG = colors.bg
const WORDMARK_COLOR = colors.primaryDark
const DOT_COLOR = colors.primaryLight
const WORDMARK_FONT = fonts.black

const NATIVE_LOGO_WIDTH = 250 // keep equal to imageWidth in app.config.js
const LOGO_SETTLED_SCALE = 0.56
const MIN_INTRO_MS = 1500 // never cut the intro off mid-flight
const MAX_WAIT_MS = 10000 // a stuck loading gate must not trap the user here

type Illustration = 'landscape' | 'heart' | 'family' | 'sea'

interface CardSpec {
  x: number // offset from the screen centre, in design points (390×844)
  y: number
  rotate: number // degrees
  size: number // photo width; the polaroid frame adds a little around it
  illustration: Illustration
  tint: string
  accent: string
}

// Laid out around a logo settled at ~140pt; the wordmark sits at +110.
const CARDS: CardSpec[] = [
  { x: -112, y: -178, rotate: -11, size: 92, illustration: 'landscape', tint: colors.tripTint, accent: colors.trip },
  { x: 110, y: -205, rotate: 8, size: 84, illustration: 'heart', tint: colors.circleTint, accent: colors.accent },
  { x: -138, y: 12, rotate: 7, size: 80, illustration: 'family', tint: colors.primaryTint, accent: colors.primary },
  { x: 136, y: -8, rotate: -9, size: 92, illustration: 'sea', tint: colors.milestoneBg, accent: colors.milestone },
  { x: -96, y: 238, rotate: -5, size: 78, illustration: 'heart', tint: colors.milestoneBg, accent: colors.milestone },
  { x: 102, y: 252, rotate: 11, size: 86, illustration: 'family', tint: colors.updateBg, accent: colors.accent },
]

interface Props {
  ready: boolean
  onFinish: () => void
}

export default function AnimatedSplash({ ready, onFinish }: Props) {
  const reduceMotion = useReducedMotion()
  const { width, height } = useWindowDimensions()
  // Design positions are for a 390×844 phone; shrink on small screens, never grow.
  const scale = Math.min(1, width / 390, height / 844)
  const [fontsLoaded] = useFonts({ Nunito_900Black })

  const logoScale = useSharedValue(1)
  const logoY = useSharedValue(0)
  const wordmark = useSharedValue(0)
  const cardsIn = useSharedValue(0)
  const exit = useSharedValue(0)
  const overlayOpacity = useSharedValue(1)

  const [introDone, setIntroDone] = useState(false)
  const exiting = useRef(false)

  // The native splash hides once our identical logo is on screen; a timer
  // backs that up in case the image load event never arrives.
  const nativeHidden = useRef(false)
  const hideNative = () => {
    if (nativeHidden.current) return
    nativeHidden.current = true
    SplashScreen.hideAsync().catch(() => {})
  }
  useEffect(() => {
    const timer = setTimeout(hideNative, 1200)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    const ease = Easing.out(Easing.cubic)
    if (reduceMotion) {
      logoScale.value = withTiming(LOGO_SETTLED_SCALE, { duration: 250 })
      logoY.value = withTiming(-24 * scale, { duration: 250 })
      cardsIn.value = withTiming(1, { duration: 300 })
      wordmark.value = withTiming(1, { duration: 300 })
    } else {
      logoScale.value = withDelay(
        120,
        withSequence(
          withTiming(1.06, { duration: 180, easing: ease }),
          withSpring(LOGO_SETTLED_SCALE, { damping: 13, stiffness: 140 })
        )
      )
      logoY.value = withDelay(300, withSpring(-24 * scale, { damping: 16, stiffness: 120 }))
      cardsIn.value = withDelay(380, withTiming(1, { duration: 900, easing: Easing.out(Easing.back(1.1)) }))
      wordmark.value = withDelay(700, withTiming(1, { duration: 520, easing: ease }))
    }
    const timer = setTimeout(() => setIntroDone(true), reduceMotion ? 500 : MIN_INTRO_MS)
    return () => clearTimeout(timer)
  }, [reduceMotion])

  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), MAX_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!(introDone && (ready || timedOut)) || exiting.current) return
    exiting.current = true
    const duration = reduceMotion ? 220 : 420
    exit.value = withTiming(1, { duration: duration + 80, easing: Easing.in(Easing.cubic) })
    overlayOpacity.value = withDelay(
      reduceMotion ? 0 : 120,
      withTiming(0, { duration }, (finished) => {
        if (finished) runOnJS(onFinish)()
      })
    )
  }, [introDone, ready, timedOut])

  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlayOpacity.value }))
  const logoStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: logoY.value }, { scale: logoScale.value * (1 + exit.value * (reduceMotion ? 0 : 0.18)) }],
  }))
  const wordmarkStyle = useAnimatedStyle(() => ({
    opacity: wordmark.value * (1 - exit.value),
    transform: [{ translateY: (1 - wordmark.value) * 18 * scale }],
  }))

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, overlayStyle]} pointerEvents={ready ? 'none' : 'auto'}>
      {CARDS.map((card, i) => (
        <PhotoCard
          key={i}
          spec={card}
          index={i}
          scale={scale}
          progress={cardsIn}
          exit={exit}
          reduceMotion={reduceMotion}
        />
      ))}

      <Animated.View style={logoStyle}>
        <Image
          source={require('../../assets/splash-icon.png')}
          style={{ width: NATIVE_LOGO_WIDTH, height: NATIVE_LOGO_WIDTH }}
          onLoadEnd={hideNative}
          fadeDuration={0}
          accessibilityIgnoresInvertColors
        />
      </Animated.View>

      <Animated.View style={[styles.below, { top: height / 2 + 64 * scale }, wordmarkStyle]}>
        <Text
          style={[
            styles.wordmark,
            { fontSize: 40 * scale },
            fontsLoaded ? { fontFamily: WORDMARK_FONT } : styles.wordmarkFallback,
          ]}
          accessibilityRole="header"
        >
          Famlin
        </Text>
        <LoadingDots reduceMotion={reduceMotion} />
      </Animated.View>
    </Animated.View>
  )
}

function PhotoCard({
  spec,
  index,
  scale,
  progress,
  exit,
  reduceMotion,
}: {
  spec: CardSpec
  index: number
  scale: number
  progress: SharedValue<number>
  exit: SharedValue<number>
  reduceMotion: boolean
}) {
  const size = spec.size * scale
  const x = spec.x * scale
  const y = spec.y * scale
  // Each card starts a beat after the previous one: a slice of the shared 0→1.
  const start = index * 0.07
  const bob = useSharedValue(0)

  useEffect(() => {
    if (reduceMotion) return
    bob.value = withDelay(
      1200 + index * 140,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 1700 + index * 120, easing: Easing.inOut(Easing.sin) }),
          withTiming(-1, { duration: 1700 + index * 120, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        true
      )
    )
  }, [reduceMotion])

  const style = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (progress.value - start) / (1 - start)))
    const fly = reduceMotion ? 1 : t // reduced motion: appear in place, just fade
    const out = reduceMotion ? 0 : exit.value * 0.35 // drift apart on exit
    return {
      opacity: Math.min(1, t * 1.6) * (1 - exit.value),
      transform: [
        { translateX: x * (fly + out) },
        { translateY: y * (fly + out) + bob.value * 5 * scale },
        { rotate: `${spec.rotate * fly + bob.value * 1.5}deg` },
        { scale: 0.35 + 0.65 * fly },
      ],
    }
  })

  return (
    <Animated.View
      style={[styles.card, { padding: 5 * scale, paddingBottom: 16 * scale, borderRadius: 6 * scale }, style]}
    >
      <PhotoIllustration kind={spec.illustration} size={size} tint={spec.tint} accent={spec.accent} id={`p${index}`} />
    </Animated.View>
  )
}

// Stand-in "photos": no real family photos exist before sign-in, so each card
// is a small drawn scene in one of Famlin's post-type colour families.
function PhotoIllustration({
  kind,
  size,
  tint,
  accent,
  id,
}: {
  kind: Illustration
  size: number
  tint: string
  accent: string
  id: string
}) {
  const h = size * 0.82
  return (
    <Svg width={size} height={h} viewBox="0 0 100 82">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={tint} />
          <Stop offset="1" stopColor={colors.white} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="82" rx="3" fill={`url(#${id})`} />
      {kind === 'landscape' && (
        <>
          <Circle cx="72" cy="22" r="9" fill={colors.milestone} opacity={0.9} />
          <Path d="M0 64 L28 36 L50 56 L66 42 L100 70 L100 82 L0 82 Z" fill={accent} opacity={0.75} />
          <Path d="M0 72 Q30 58 60 70 T100 66 L100 82 L0 82 Z" fill={accent} />
        </>
      )}
      {kind === 'sea' && (
        <>
          <Circle cx="50" cy="40" r="14" fill={accent} opacity={0.85} />
          <Path d="M0 50 Q12 45 25 50 T50 50 T75 50 T100 50 L100 82 L0 82 Z" fill={colors.trip} opacity={0.55} />
          <Path d="M0 62 Q12 57 25 62 T50 62 T75 62 T100 62 L100 82 L0 82 Z" fill={colors.trip} opacity={0.8} />
        </>
      )}
      {kind === 'heart' && (
        <Path
          d="M50 68 C26 52 18 40 18 30 C18 20 26 13 35 13 C42 13 47 17 50 23 C53 17 58 13 65 13 C74 13 82 20 82 30 C82 40 74 52 50 68 Z"
          fill={accent}
        />
      )}
      {kind === 'family' && (
        <>
          <Circle cx="30" cy="32" r="9" fill={accent} />
          <Rect x="18" y="44" width="24" height="38" rx="11" fill={accent} />
          <Circle cx="70" cy="30" r="10" fill={accent} opacity={0.8} />
          <Rect x="57" y="43" width="26" height="39" rx="12" fill={accent} opacity={0.8} />
          <Circle cx="50" cy="48" r="7" fill={colors.accent} />
          <Rect x="41" y="57" width="18" height="25" rx="8" fill={colors.accent} />
        </>
      )}
    </Svg>
  )
}

function LoadingDots({ reduceMotion }: { reduceMotion: boolean }) {
  return (
    <View style={styles.dots}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} index={i} reduceMotion={reduceMotion} />
      ))}
    </View>
  )
}

function Dot({ index, reduceMotion }: { index: number; reduceMotion: boolean }) {
  const pulse = useSharedValue(0)
  useEffect(() => {
    if (reduceMotion) return
    pulse.value = withDelay(
      900 + index * 160,
      withRepeat(withSequence(withTiming(1, { duration: 420 }), withTiming(0, { duration: 420 })), -1, false)
    )
  }, [reduceMotion])
  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + pulse.value * 0.65,
    transform: [{ translateY: -pulse.value * 4 }],
  }))
  return <Animated.View style={[styles.dot, style]} />
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: BG,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    zIndex: 1000,
  },
  card: {
    position: 'absolute',
    backgroundColor: colors.white,
    shadowColor: colors.textTitle,
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  below: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  wordmark: {
    color: WORDMARK_COLOR,
    letterSpacing: 0.5,
  },
  wordmarkFallback: {
    fontWeight: '900',
  },
  dots: {
    flexDirection: 'row',
    marginTop: 14,
    gap: 7,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: DOT_COLOR,
  },
})
