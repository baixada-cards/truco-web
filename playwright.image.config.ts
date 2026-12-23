import { defineConfig } from '@playwright/test'
import config from './playwright.config'

// The pilot starts both configured services on the host before entering Docker.
export default defineConfig({ ...config, webServer: [] })
