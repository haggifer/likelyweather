import AxeBuilder from '@axe-core/playwright'
import { expect, Page, Route, test } from '@playwright/test'

const KYIV = 'kyiv-ua-703448'
const LONDON = 'london-gb-2643743'
const NEW_YORK = 'new-york-us-5128581'
// Set for both the build and the run to cover the analytics script, as the phone suite does with the app promo URL.
const UMAMI_WEBSITE_ID = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID
// A seed city, so the nearest stored city is right there; and a spot in the ocean, hundreds of kilometres from any.
const KHARKIV_POSITION = { latitude: 49.9935, longitude: 36.2304 }
const MID_ATLANTIC = { latitude: 30, longitude: -40 }

// The overview card is the first card on the landing page; its title names the city.
const getOverviewTitle = (page: Page) => page.locator('[data-slot=card] [data-slot=card-title]').first()

// A chip is a city button and a star button; the stars have only an aria-label.
const getChipNames = (page: Page) =>
    page.getByRole('group', { name: 'Start with' }).locator('button[aria-pressed]:not([aria-label])').allInnerTexts()

const toStoredPlace = (id: number, name: string) => ({
    id,
    slug: `${name.toLowerCase()}-${id}`,
    name,
    country: 'X',
    countryCode: 'XX',
})

const getSeriousViolations = async (page: Page) => {
    const { violations } = await new AxeBuilder({ page }).analyze()

    return violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.nodes.length} nodes`)
}

test.beforeEach(async ({ context }) => {
    // Every test starts in English, whatever an earlier test chose.
    await context.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: 'http://localhost:3100' }])
})

test('search tracks a new city, shows its overview, then its dashboard', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('combobox', { name: 'Search any place' }).fill('Vinnytsia')
    await page.getByRole('option', { name: /Vinnytsia/ }).click()

    await expect(page).toHaveURL(/city=vinnytsia-ua-689558/)
    await expect(getOverviewTitle(page)).toContainText('Vinnytsia')
    await expect(page.locator('[data-slot=card] svg[role=img]').first()).toBeVisible()

    await page.getByRole('link', { name: 'Open details' }).click()

    await expect(page).toHaveURL(/\/city\/vinnytsia-ua-689558/)
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Vinnytsia')
    await expect(page.locator('main svg[role=img]').first()).toBeVisible()
})

test('a first visit starts with the largest places of the viewer country', async ({ browser }) => {
    // CloudFront sets this header in production; here the test sends it the way CloudFront would.
    const context = await browser.newContext({ extraHTTPHeaders: { 'CloudFront-Viewer-Country': 'UA' } })
    const page = await context.newPage()
    const defaultCityRequests: string[] = []
    page.on('request', (request) => {
        if (request.url().includes(`/api/cities/${NEW_YORK}`)) defaultCityRequests.push(request.url())
    })

    await page.goto('/')

    await expect.poll(() => getChipNames(page)).toEqual(expect.arrayContaining(['Kyiv', 'Kharkiv']))
    await expect(getOverviewTitle(page)).toContainText('Kyiv')
    await expect(page.locator('[data-slot=card] svg[role=img]').first()).toBeVisible()
    expect(defaultCityRequests).toEqual([])

    await context.close()
})

test('"Use my location" opens the nearest stored city when it is close', async ({ browser }) => {
    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: KHARKIV_POSITION })
    const page = await context.newPage()

    await page.goto('/')
    await page.getByRole('button', { name: 'Use my location' }).click()

    await expect(page).toHaveURL(/city=kharkiv-ua-706483/)
    await expect(getOverviewTitle(page)).toContainText('Kharkiv')
    await expect.poll(() => getChipNames(page)).toContain('Kharkiv')

    await context.close()
})

test('"Use my location" far from every stored city offers the nearest one instead', async ({ browser }) => {
    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: MID_ATLANTIC })
    const page = await context.newPage()

    await page.goto('/')
    await page.getByRole('button', { name: 'Use my location' }).click()

    await expect(page.getByText(/The nearest stored city is .*, [\d,]+ km away/)).toBeVisible()
    await page.getByRole('button', { name: 'Search' }).click()
    await expect(page.getByRole('combobox', { name: 'Search any place' })).toBeFocused()

    await context.close()
})

test('"Use my location" without permission says so and leaves the city alone', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Use my location' }).click()

    await expect(page.getByText('Location is not available; search for your city instead')).toBeVisible()
    await expect(page).not.toHaveURL(/city=/)
})

test('a "Start with" chip switches the overview in place', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'London', exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`city=${LONDON}`))
    await expect(getOverviewTitle(page)).toContainText('London')
})

test('the dashboard switches variables and draws precipitation as bars', async ({ page }) => {
    await page.goto(`/city/${KYIV}`)
    await page.getByRole('radio', { name: 'Precipitation' }).click()

    await expect(page).toHaveURL(/v=precip/)
    await expect(page.locator('main [data-slot=card-title]').first()).toHaveText('Precipitation')
    // The bars sit in the chart's static drawing, under the interactive layer that carries the chart's name.
    await expect(page.locator('main svg rect[rx="2"]').first()).toBeAttached()
})

// The charts scroll inside their cards, which would clip a ring drawn on the chart itself; the ring sits on the frame
// around the scroller instead, so keyboard focus stays visible.
test('a focused chart shows its focus ring around the scrolling plot', async ({ page }) => {
    await page.goto(`/?city=${LONDON}`)

    const chart = page.getByRole('img', { name: /^Median forecast for London/ })

    await chart.focus()

    const shadow = await chart.evaluate((svg) => getComputedStyle(svg.closest('.rounded-sm')!).boxShadow)

    expect(shadow).not.toBe('none')
})

test('a mouse drag anywhere on a chart scrolls it sideways and picks no slot', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a finger scrolls the chart natively')

    await page.goto(`/?city=${LONDON}`)

    const chart = page.getByRole('img', { name: /^Median forecast for London/ })
    const scroller = chart.locator('xpath=ancestor::div[contains(@class, "overflow-x-auto")][1]')
    const box = (await scroller.boundingBox())!
    const start = { x: box.x + box.width * 0.7, y: box.y + box.height / 2 }
    const scrollLeft = await scroller.evaluate((node) => node.scrollLeft)

    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x - 200, start.y, { steps: 10 })
    await page.mouse.up()

    await expect.poll(() => scroller.evaluate((node) => node.scrollLeft)).toBe(scrollLeft + 200)
    await expect(chart.locator('circle')).toHaveCount(0)
})

// The recording's days do not fit a narrow window; a mouse drags the row like a finger, and it snaps to a tile on release.
test('a mouse drag scrolls the disagreement tiles sideways', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a finger scrolls the tiles natively')

    await page.setViewportSize({ width: 480, height: 900 })
    await page.goto(`/city/${KYIV}`)

    const row = page.getByRole('region', { name: 'Disagreement by day' })

    await row.scrollIntoViewIfNeeded()
    await expect.poll(() => row.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(100)

    const box = (await row.boundingBox())!
    const start = { x: box.x + box.width * 0.8, y: box.y + box.height / 2 }

    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x - 150, start.y, { steps: 10 })
    await page.mouse.up()

    await expect.poll(() => row.evaluate((node) => node.scrollLeft)).toBeGreaterThan(100)
})

// Every overview series arrives with the first load: asking for one later would collect a newer run for that panel
// alone once the stored one is 3 hours old.
test('showing a hidden overview panel draws it without another request', async ({ page }) => {
    await page.goto(`/?city=${LONDON}`)
    await expect(page.getByRole('img', { name: /^Median forecast for London/ })).toBeVisible()

    const requests: string[] = []

    page.on('request', (request) => {
        if (request.url().includes('/latest')) requests.push(request.url())
    })
    await page.getByRole('button', { name: 'Variables', exact: true }).click()
    await page.getByRole('button', { name: 'Show Humidity' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Shown variables' })).toBeHidden()

    await expect(page.getByText('Humidity', { exact: true })).toBeVisible()
    expect(requests).toEqual([])
})

test('a panel moves by keyboard with its handle, and Escape cancels a move without closing the menu', async ({
    page,
}) => {
    await page.goto(`/?city=${LONDON}`)
    await page.getByRole('button', { name: 'Variables', exact: true }).click()

    const handle = page.getByRole('button', { name: 'Reorder Temperature' })
    const rows = page.getByRole('dialog', { name: 'Shown variables' }).getByRole('listitem')

    // dnd-kit measures the rows and settles the row under the held one a render or two after each key, and ignores or
    // misplaces a key that comes sooner. Its live region announces the position once it has, so each key waits for it.
    const expectAnnouncedAt = (position: number) =>
        expect(page.getByRole('status').filter({ hasText: `Temperature is at position ${position} of` })).toBeAttached()

    const moveDown = async (position: number, finalKey: string) => {
        await page.keyboard.press('Space')
        await expect(handle).toHaveAttribute('aria-pressed', 'true')
        await expectAnnouncedAt(position)
        await page.keyboard.press('ArrowDown')
        await expect(handle.locator('xpath=ancestor::li')).toHaveAttribute('style', /translate3d\(0px, [1-9]/)
        await expectAnnouncedAt(position + 1)
        await page.keyboard.press(finalKey)
        await expect(handle).not.toHaveAttribute('aria-pressed')
    }

    await handle.focus()
    await moveDown(1, 'Space')
    await expect(rows.nth(1)).toContainText('Temperature')
    await expect(handle).toBeFocused()
    await moveDown(2, 'Escape')
    await expect(rows.nth(1)).toContainText('Temperature')
    await expect(page.getByRole('dialog', { name: 'Shown variables' })).toBeVisible()
    await page.getByRole('button', { name: 'Hide Temperature' }).click()
    await expect(rows.nth(1).getByRole('button', { name: 'Show Temperature' })).toBeVisible()
})

test('the archive picks its period on a range calendar, capped at twelve days, and keeps it', async ({
    page,
    isMobile,
}) => {
    await page.goto(`/archive?city=${LONDON}`)

    await expect(page.getByRole('img', { name: /^Past weather for London/ })).toBeVisible()

    const trigger = page.getByRole('button', { name: /^Period: / })

    await trigger.click()

    for (let i = 0; i < 36 && !(await page.getByRole('button', { name: 'January 2026' }).isVisible()); i++) {
        await page.getByRole('button', { name: 'Previous month' }).click()
    }

    await page.getByRole('button', { name: /January 1, 2026/ }).click()
    // The first tap leaves the eleven days after it; later days are disabled.
    await expect(page.getByRole('button', { name: /January 13, 2026/ })).toHaveAttribute('aria-disabled', 'true')
    await page.getByRole('button', { name: /January 12, 2026/ }).click()

    await expect(trigger).toHaveAccessibleName('Period: 01.01.2026 – 12.01.2026')
    await expect(page.getByRole('img', { name: /1 Jan 2026 to 12 Jan 2026/ })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Period: 01.01.2026 – 12.01.2026' })).toBeVisible()

    if (!isMobile) {
        await expect(
            page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Archive' }),
        ).toHaveAttribute('aria-current', 'page')
    }
})

// Months span 4 to 6 weeks; the calendar always draws 6, so the arrows stay under the finger while paging.
test('the archive calendar keeps its size and its arrows in place from month to month', async ({ page }) => {
    await page.goto(`/archive?city=${LONDON}`)
    await page.getByRole('button', { name: /^Period: / }).click()

    const previous = page.getByRole('button', { name: 'Previous month' })
    const grid = page.getByRole('grid')
    const places = new Set<string>()

    // The opening animation scales the calendar, which would distort the first measurement.
    await page.waitForFunction(() => document.getAnimations().length === 0)

    for (let i = 0; i < 12; i++) {
        const arrow = await previous.boundingBox()
        const days = await grid.boundingBox()

        places.add(`${arrow?.x},${arrow?.y},${days?.height}`)
        await previous.click()
    }

    expect(places.size).toBe(1)
})

test('the archive calendar jumps to a year from its title and back to its days', async ({ page }) => {
    await page.goto(`/archive?city=${LONDON}`)
    await page.getByRole('button', { name: /^Period: / }).click()
    await page.getByTitle('Choose a year').click()

    const years = page.getByRole('group', { name: 'Choose a year' })

    await expect(years.getByRole('button', { name: '1940' })).toBeAttached()
    await expect(page.getByRole('button', { name: 'Previous month' })).toBeDisabled()
    await years.getByRole('button', { name: '1999' }).click()

    await expect(years).toBeHidden()
    await expect(page.getByTitle('Choose a year')).toHaveAccessibleName(/1999$/)
    await expect(page.getByTitle('Choose a year')).toBeFocused()
    await page
        .getByRole('button', { name: /1, 1999/ })
        .first()
        .click()
    await page
        .getByRole('button', { name: /3, 1999/ })
        .first()
        .click()
    await expect(page.getByRole('button', { name: /^Period: 01\.\d\d\.1999 – 03\.\d\d\.1999$/ })).toBeVisible()
})

// Only the page's clock moves: the server still sees a fresh run, answers the automatic refresh with it, and isn't asked
// again. Earlier tests may have fetched the run, so the clock moves from its fetch time.
test('an overview refreshes by itself once its run is 3 hours old, and only once', async ({ page }) => {
    await page.clock.install()

    const firstRun = page.waitForResponse((response) => response.url().includes('/latest'))

    await page.goto(`/?city=${LONDON}`)
    await expect(page.getByRole('img', { name: /^Median forecast for London/ })).toBeVisible()

    const { fetchedAt } = (await (await firstRun).json()) as { fetchedAt: string }
    const pageNow = await page.evaluate(() => Date.now())
    const untilDue = new Date(fetchedAt).getTime() + 3 * 60 * 60_000 - pageNow
    const requests: string[] = []

    page.on('request', (request) => {
        if (request.url().includes('/latest')) requests.push(request.url())
    })
    await page.clock.fastForward(untilDue - 2 * 60_000)
    expect(requests).toEqual([])

    await page.clock.fastForward('00:03:00')
    await expect.poll(() => requests.length).toBeGreaterThan(0)

    const count = requests.length

    await page.clock.fastForward('00:10:00')
    expect(requests).toHaveLength(count)
})

test('the header marks Overview on the landing and Details on a city dashboard', async ({ page, isMobile }) => {
    test.skip(isMobile, 'phones reach the pages through the menu')

    const nav = page.getByRole('navigation', { name: 'Main' })

    await page.goto('/')
    await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
    await page.goto(`/city/${KYIV}`)
    await expect(nav.getByRole('link', { name: 'Details' })).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current')
})

test('Details in the header opens the dashboard of the city the overview shows', async ({ page, isMobile }) => {
    test.skip(isMobile, 'phones reach the pages through the menu')

    await page.goto(`/?city=${LONDON}`)
    await expect(getOverviewTitle(page)).toContainText('London')
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Details' }).click()

    await expect(page).toHaveURL(new RegExp(`/city/${LONDON}`))
})

test('an unknown city page says so and offers the search', async ({ page }) => {
    await page.goto('/city/nowhere-xx-1')

    await expect(page.getByRole('heading', { name: 'This city is not in Likely Weather' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Search any place' })).toBeVisible()
})

test('the language menu switches the interface to Ukrainian', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Language' }).click()
    await page.getByRole('menuitemradio', { name: 'Українська' }).click()

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Likely Weather: порівняння прогнозів погоди')
})

test('a flag is cached for a month, so no view waits on the web function for it', async ({ request }) => {
    const response = await request.get('/flags/UA.svg')

    expect(response.ok()).toBe(true)
    expect(response.headers()['cache-control']).toBe('public, max-age=2592000')
})

test('the visitor count loads only in a build with its website ID, and counts only on the live domain', async ({
    page,
}) => {
    await page.goto('/')

    const analytics = page.locator('script[src="https://cloud.umami.is/script.js"]')

    if (UMAMI_WEBSITE_ID) {
        await expect(analytics).toHaveAttribute('data-website-id', UMAMI_WEBSITE_ID)
        await expect(analytics).toHaveAttribute('data-domains', 'likelyweather.com')
    } else {
        await expect(analytics).toHaveCount(0)
    }
})

for (const path of ['/', `/city/${KYIV}`]) {
    test(`${path} has no serious accessibility violations`, async ({ page }) => {
        await page.goto(path)
        await expect(page.locator('svg[role=img]').first()).toBeVisible()

        const serious = await getSeriousViolations(page)

        expect(serious).toEqual([])
    })
}

test('a desktop never sees the "Get the app" bar', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop only')

    await page.goto('/')
    await expect(page.locator('main h1').first()).toBeVisible()
    await expect(page.getByRole('region', { name: 'Get the Android app' })).toHaveCount(0)
})

test('the footer links to the privacy policy and the terms', async ({ page }) => {
    for (const [link, heading] of [
        ['Privacy Policy', 'Privacy Policy'],
        ['Terms of Use', 'Terms of Use'],
    ]) {
        await page.goto('/methodology')
        await page.getByRole('contentinfo').getByRole('link', { name: link }).click()
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading)

        const serious = await getSeriousViolations(page)

        expect(serious).toEqual([])
    }
})

// Without SES settings the API logs the message instead of sending it.
test('Contact us in the footer sends a message once both fields are filled', async ({ page }) => {
    await page.goto('/methodology')
    await page.getByRole('contentinfo').getByRole('button', { name: 'Contact us' }).click()

    const dialog = page.getByRole('dialog', { name: 'Contact us' })
    const send = dialog.getByRole('button', { name: 'Send' })

    await expect(send).toBeDisabled()
    await dialog.getByPlaceholder('Your email').fill('reader@example')
    await dialog.getByPlaceholder('Your email').blur()
    await expect(dialog.getByText('Enter a valid email address, like name@example.com.')).toBeVisible()
    await dialog.getByPlaceholder('Your email').fill('reader@example.com')
    await expect(dialog.getByText('Enter a valid email address, like name@example.com.')).toBeHidden()
    await expect(send).toBeDisabled()
    await dialog.getByPlaceholder('Your question or comment').fill('Hello from the end-to-end suite')
    await send.click()

    await expect(dialog).toBeHidden()
    await expect(
        page
            .getByRole('region', { name: /^Notifications/ })
            .getByText('Thank you! Your message is sent, and we will reply to your email.'),
    ).toBeVisible()
})

test('The contact dialog fills its 36rem cap up to 480 px wide and is as tall as its form beyond, with Send on screen', async ({
    page,
}) => {
    const maxHeight = 36 * 16

    await page.goto('/methodology')
    await page.getByRole('contentinfo').getByRole('button', { name: 'Contact us' }).click()

    const dialog = page.getByRole('dialog', { name: 'Contact us' })

    // A phone, the widest width that still fills, and a tablet, which gets the phone layout but its form's height.
    for (const size of [
        { width: 375, height: 812 },
        { width: 480, height: 812 },
        { width: 768, height: 1024 },
    ]) {
        await page.setViewportSize(size)

        // The computed height, which the opening animation's scale leaves alone.
        const height = await dialog.evaluate((element) => parseFloat(getComputedStyle(element).height))
        const sendBox = await dialog.getByRole('button', { name: 'Send' }).boundingBox()

        if (size.width <= 480) expect(height).toBe(maxHeight)
        else expect(height).toBeLessThan(maxHeight)

        expect(sendBox && sendBox.y + sendBox.height).toBeLessThanOrEqual(size.height)
    }
})

// Holds the contact form's request until the test releases it, so the reader can close the dialog mid-send. The test
// answers it itself: the API allows three messages per client a day, and the other contact tests use them up.
const holdContact = async (page: Page, answer: (route: Route) => Promise<void>) => {
    const release = Promise.withResolvers<void>()

    await page.route('**/api/contact', async (route) => {
        await release.promise
        await answer(route)
    })

    return release.resolve
}

const sendContactAndClose = async (page: Page) => {
    await page.goto('/methodology')
    await page.getByRole('contentinfo').getByRole('button', { name: 'Contact us' }).click()

    const dialog = page.getByRole('dialog', { name: 'Contact us' })

    await dialog.getByPlaceholder('Your email').fill('reader@example.com')
    await dialog.getByPlaceholder('Your question or comment').fill('Hello from the end-to-end suite')
    await dialog.getByRole('button', { name: 'Send' }).click()
    await expect(dialog.getByRole('button', { name: 'Sending…' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    return dialog
}

const getToast = (page: Page, text: string) => page.getByRole('region', { name: /^Notifications/ }).getByText(text)

test('a message sent from a dialog closed mid-send leaves the reopened dialog and its text alone', async ({ page }) => {
    const release = await holdContact(page, (route) => route.fulfill({ json: { ok: true } }))
    const dialog = await sendContactAndClose(page)

    await page.getByRole('contentinfo').getByRole('button', { name: 'Contact us' }).click()
    await dialog.getByPlaceholder('Your question or comment').fill('A second thought')
    release()

    await expect(getToast(page, 'Thank you! Your message is sent, and we will reply to your email.')).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByPlaceholder('Your question or comment')).toHaveValue('A second thought')
})

test('a message that fails after its dialog was closed says so in a toast', async ({ page }) => {
    const release = await holdContact(page, (route) =>
        route.fulfill({ status: 429, json: { error: { code: 'contact_limit', message: 'Daily limit reached' } } }),
    )

    await sendContactAndClose(page)
    release()

    await expect(
        getToast(page, 'Your message was not sent. No more messages can be sent today. Try again tomorrow.'),
    ).toBeVisible()
})

test('a searched city becomes the first chip and the oldest one drops', async ({ page }) => {
    await page.goto('/')
    await expect.poll(() => getChipNames(page)).toEqual(['New York', 'London', 'Paris', 'Kyiv'])

    await page.getByRole('combobox', { name: 'Search any place' }).fill('Vinnytsia')
    await page.getByRole('option', { name: /Vinnytsia/ }).click()

    await expect.poll(() => getChipNames(page)).toEqual(['Vinnytsia', 'New York', 'London', 'Paris'])
})

test('a pinned city moves to the front of the chips and opens the landing page', async ({ page }) => {
    await page.goto(`/city/${LONDON}`)
    await page.getByRole('button', { name: 'Add London to favorites' }).click()

    await expect(page.getByRole('button', { name: 'Remove London from favorites' })).toBeVisible()

    await page.goto('/')

    await expect.poll(() => getChipNames(page)).toEqual(['London', 'New York', 'Paris', 'Kyiv'])
    await expect(getOverviewTitle(page)).toContainText('London')
})

test('the star explains why it is disabled once four places are favorites', async ({ page, isMobile }) => {
    const favorites = [
        toStoredPlace(1, 'Alpha'),
        toStoredPlace(2, 'Beta'),
        toStoredPlace(3, 'Gamma'),
        toStoredPlace(4, 'Delta'),
    ]

    await page.addInitScript(
        (value) => localStorage.setItem('fa.places', value),
        JSON.stringify({ favorites, recents: [] }),
    )

    await page.goto(`/city/${KYIV}`)

    const star = page.getByRole('button', { name: 'Add Kyiv to favorites' })

    await expect(star).toBeDisabled()

    if (isMobile) {
        await star.locator('..').tap()
        await expect(page.getByRole('dialog')).toContainText('You already have 4 favorites')
    } else {
        await star.locator('..').hover()
        await expect(page.getByRole('tooltip')).toContainText('You already have 4 favorites')
    }
})

test('the empty search box offers your places', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('combobox', { name: 'Search any place' }).focus()

    await expect(page.getByRole('group', { name: 'Your places' }).getByRole('option')).toHaveText([
        /New York/,
        /London/,
        /Paris/,
        /Kyiv/,
    ])
})

test('the star on a chip pins the city to the front and unpins it again', async ({ page, isMobile }) => {
    test.skip(isMobile, 'phones only show a chip star')

    await page.goto('/')
    await expect.poll(() => getChipNames(page)).toEqual(['New York', 'London', 'Paris', 'Kyiv'])

    // The overview card's star names its city too, so the chip's star is found inside the chips.
    const chips = page.getByRole('group', { name: 'Start with' })

    await chips.getByRole('button', { name: 'Add Paris to favorites' }).click()

    await expect.poll(() => getChipNames(page)).toEqual(['Paris', 'New York', 'London', 'Kyiv'])
    await expect(chips.getByRole('button', { name: 'Remove Paris from favorites' })).toBeVisible()

    await chips.getByRole('button', { name: 'Remove Paris from favorites' }).click()

    await expect(chips.getByRole('button', { name: 'Add Paris to favorites' })).toBeVisible()
})

// On phones a tap meant for a city never pins it, so the chips carry no star button; the overview card's star pins.
test('a phone chip only shows its star, and a tap on it opens the city', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone layout only')

    await page.goto('/')

    const chips = page.getByRole('group', { name: 'Start with' })

    await expect(chips.getByRole('button', { name: /to favorites$/ })).toHaveCount(0)
    await chips.getByRole('button', { name: 'Paris', exact: true }).click()

    await expect(getOverviewTitle(page)).toContainText('Paris')
    await expect.poll(() => getChipNames(page)).toEqual(['New York', 'London', 'Paris', 'Kyiv'])
})

test('the empty search box lists more searched places than the chips show', async ({ page }) => {
    const recents = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].map((name, i) => toStoredPlace(i + 1, name))

    await page.addInitScript(
        (value) => localStorage.setItem('fa.places', value),
        JSON.stringify({ favorites: [], recents }),
    )

    await page.goto('/')
    await page.getByRole('combobox', { name: 'Search any place' }).focus()

    await expect(page.getByRole('group', { name: 'Your places' }).getByRole('option')).toHaveCount(6)
    await expect.poll(() => getChipNames(page)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])
})
