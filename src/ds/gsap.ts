import gsap from 'gsap'
import { useGSAP } from '@gsap/react'
import { prefersReducedMotion } from './motion'

gsap.registerPlugin(useGSAP)

export const GSAP_EASE = {
  out: 'power3.out',
  settle: 'power2.out',
  draw: 'expo.out',
  inOut: 'power2.inOut',
} as const

export function isReducedMotion(): boolean {
  return prefersReducedMotion()
}

export { gsap, useGSAP }
