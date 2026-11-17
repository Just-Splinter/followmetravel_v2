import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

/**
 * Motion with React Native's own Animated API and the native driver (transform and opacity run
 * on the UI thread, like Reanimated, without its ~850 KB of JavaScript: spec §7 asks for a
 * bundle under 4 MB). One entrance (fade + 10 pt rise), a press spring, a skeleton pulse; all
 * off when the system asks to reduce motion.
 */
let reduce = false;
const listeners = new Set<(v: boolean) => void>();
let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  void AccessibilityInfo.isReduceMotionEnabled?.()
    .then((v) => {
      reduce = !!v;
      listeners.forEach((l) => l(reduce));
    })
    .catch(() => undefined);
  AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => {
    reduce = v;
    listeners.forEach((l) => l(v));
  });
}

export function useReducedMotion(): boolean {
  const [v, setV] = useState(reduce);
  useEffect(() => {
    watch();
    listeners.add(setV);
    return () => {
      listeners.delete(setV);
    };
  }, []);
  return v;
}

/** A press spring: scale goes to 0.97 on press in, back to 1 on release. */
export function usePressScale() {
  const scale = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotion();
  const to = (value: number) => {
    if (reduced) return;
    Animated.spring(scale, { toValue: value, useNativeDriver: true, speed: 40, bounciness: 4 }).start();
  };
  return { style: { transform: [{ scale }] }, pressIn: () => to(0.97), pressOut: () => to(1) };
}

/** Skeleton pulse: opacity 0.55 ↔ 1, looping. */
export function usePulse() {
  const opacity = useRef(new Animated.Value(0.55)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 800, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(opacity, { toValue: 0.55, duration: 800, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reduced]);
  return { opacity };
}

/** The one entrance: fade in with a rise of `distance` points (sheet: from below the screen). */
export function useEntrance(distance = 10, duration = 260) {
  const progress = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    Animated.timing(progress, { toValue: 1, duration, useNativeDriver: true, easing: Easing.bezier(0.2, 0.8, 0.2, 1) }).start();
  }, [progress, reduced, duration]);
  return {
    opacity: progress,
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }],
  };
}
