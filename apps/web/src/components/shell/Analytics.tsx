import Script from 'next/script'

const WEBSITE_ID = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID
const SCRIPT_URL = 'https://cloud.umami.is/script.js'
// Only the live site counts: local, e2e and the CloudFront address send nothing even with the ID built in.
const COUNTED_DOMAINS = 'likelyweather.com'

// Umami counts daily visitors without cookies or storage on the device (privacy policy, section 1).
export function Analytics() {
    if (!WEBSITE_ID) return null

    return (
        <Script
            src={SCRIPT_URL}
            data-website-id={WEBSITE_ID}
            data-domains={COUNTED_DOMAINS}
            data-exclude-search="true"
            data-do-not-track="true"
            strategy="afterInteractive"
        />
    )
}
