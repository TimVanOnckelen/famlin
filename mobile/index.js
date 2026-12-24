import { registerRootComponent } from 'expo'
import './src/utils/outboxBackgroundTask'
import BrandedRoot from './src/branding/BrandedRoot'

// Replaces expo/AppEntry.js so the family's cached branding is applied
// before App (and every screen module) is evaluated — see BrandedRoot.
registerRootComponent(BrandedRoot)
