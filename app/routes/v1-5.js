//
// OCR register journey — version 1.5 (Figma "Future OCR register flow v1.5").
//
const { filled, validate, consumeReturnTo } = require('./journey-helpers')
const { findAddresses, filterByBuilding, serviceError } = require('./os-places')
const {
  STORE_NONE,
  SITE_ANOTHER,
  SUBSECTORS,
  activities,
  storedAt,
  storeSites,
  storageAddresses,
  addressFrom,
  setAddress,
  addressFieldNames,
  mainAddressLines,
  activityRoute,
  answered,
  registrationSummary
} = require('./v1-5-answers')
const { registrationPdf } = require('./v1-5-pdf')

const V = 'v1-5'
const P = '/' + V
const view = (name) => V + '/' + name

const SERVICE_NAME = 'Register work involving pesticides'
const REGISTRATION_REF = 'PPP-409-28G'

// For a participant who opens the email link in a browser with no answers.
const SAMPLE_CONTACT = {
  'contact-name': 'John Smith',
  'contact-job-title': 'Head of PPPs',
  'contact-telephone': '01234 567890',
  'contact-email': 'john@pesticides.co.uk'
}

// The registration an updating user signs in to. Only the contact details
// can be changed in this version, so only those come from the session.
// The contact details on that registration, before any change in this session.
const updateDefaults = (d) => ({
  'update-contact-details-name': 'John Smith',
  'update-contact-details-job-title-2': 'Head of PPPs',
  'update-contact-details-email':
    d['login-email'] || 'John.Smith@pesticides.co.uk',
  'update-contact-details-phone-2': '01234 567890'
})

// What a change page needs: the field's current value, and a Back link to
// the summary whose Change link the user followed (registration-updated once
// they have changed something, otherwise the sign-in summary).
const updatePageData = (d, field) => ({
  current: updateDefaults(d)[field],
  updateBack:
    P +
    (Object.keys(updateDefaults(d)).some((key) => key in d)
      ? '/registration-updated'
      : '/update-registration-signin')
})

const updateSummary = (d) => {
  const answer = (key) => (key in d ? d[key] : updateDefaults(d)[key])
  const contact = (label, value, page) => ({
    key: label,
    lines: [value],
    changeHref: P + '/' + page
  })
  return {
    businessRows: [
      {
        key: 'Business PPP activities',
        lines: [
          'Using PPPs as part of your work',
          'Seller of amateur plant protection products'
        ]
      },
      { key: 'Business name', lines: ['Pesticides Ltd'] },
      {
        key: 'Main address',
        lines: ['Highfield Farm', 'Farm town', 'PH1 1FT', 'England']
      },
      contact(
        'Contact name',
        answer('update-contact-details-name'),
        'update-contact-details-name'
      ),
      contact(
        'Contact role',
        answer('update-contact-details-job-title-2'),
        'update-contact-details-job-title-2'
      ),
      contact(
        'Contact email',
        answer('update-contact-details-email'),
        'update-contact-details-email'
      ),
      contact(
        'Contact telephone',
        answer('update-contact-details-phone-2'),
        'update-contact-details-phone-2'
      )
    ],
    usingRows: [
      {
        key: 'Who applies PPPs?',
        lines: ['Another organisation applies PPPs on our behalf']
      },
      {
        key: 'Third party details',
        lines: [
          'Sprayers R us',
          'Unit 1 Chemical Close',
          'Industrial Estate',
          'AB1 3AB',
          'England'
        ]
      },
      { key: 'Main sectors of work', lines: ['Agriculture', 'Horticulture'] },
      {
        key: 'Agriculture sectors',
        lines: ['Outdoor vegetable', 'Grassland or fodder']
      },
      { key: 'Horticulture sectors', lines: ['Edible protected crops'] },
      {
        key: 'Assurance schemes',
        lines: ['Red Tractor', 'Soil Association Organic']
      },
      { key: 'Where are PPPs stored?', lines: ['At sites we own'] },
      {
        key: 'PPP store location',
        lines: ['Unit 2 Another site', 'Farm town', 'PH2 2FT', 'England']
      },
      {
        key: 'PPP store location 2',
        lines: ['Unit 4 chemical close', 'Farm town', 'PH2 3TF', 'England']
      },
      {
        key: 'Quantity of PPPs or adjuvants used in the last year',
        lines: ['30 to 59 Kgs/litres']
      }
    ],
    sellingRows: [
      { key: 'Total value of PPPs sold in a typical year', lines: ['£10,000'] }
    ],
    bothActivities: true
  }
}

const routeAfter = (d, page) => {
  const route = activityRoute(d)
  return route.slice(route.indexOf(page) + 1)
}

// On to the first of `steps`, or check answers. After a check answers Change,
// to the first unanswered step (keeping returnTo), or straight back.
const goNext = (req, res, steps) => {
  const d = req.session.data
  const pending =
    d.returnTo && steps.find((page) => answered[page] && !answered[page](d))
  if (pending) return res.redirect(P + '/' + pending)
  res.redirect(P + '/' + (consumeReturnTo(req) || steps[0] || 'check-answers'))
}

const manualAddressRules = (d, prefix) => [
  {
    field: prefix + '-line-1',
    message: 'Enter address line 1',
    valid: filled(d[prefix + '-line-1'])
  },
  {
    field: prefix + '-town',
    message: 'Enter a town or city',
    valid: filled(d[prefix + '-town'])
  },
  {
    field: prefix + '-postcode',
    message: 'Enter a postcode',
    valid: filled(d[prefix + '-postcode'])
  },
  {
    field: prefix + '-country',
    message: 'Select a country',
    valid: filled(d[prefix + '-country'])
  }
]

const contactRules = (d, prefix) => [
  {
    field: prefix + '-name',
    message: 'Enter a contact name',
    valid: filled(d[prefix + '-name'])
  },
  {
    field: prefix + '-telephone',
    message: 'Enter a telephone number',
    valid: filled(d[prefix + '-telephone'])
  },
  {
    field: prefix + '-email',
    message: 'Enter an email address',
    valid: filled(d[prefix + '-email'])
  }
]

const saveMainAddress = (d, address) => {
  setAddress(d, 'address', address)
  delete d['international-address']
}

// A storage address being changed from its card replaces that card; any other
// is added to the list.
const saveStorageAddress = (d, address) => {
  const list = [...storageAddresses(d)]
  const index = Number(d['store-editing'])
  if (Number.isInteger(index) && index < list.length) {
    list[index] = address
  } else {
    list.push(address)
  }
  d['storage-addresses'] = list
}
const STORAGE_FORM_FIELDS = [
  ...addressFieldNames('store'),
  'store-building',
  'store-editing'
]
const clearStorageForm = (d) => {
  for (const field of STORAGE_FORM_FIELDS) delete d[field]
}

// OS Places address lookup: search → select (more than one match) → result →
// `save` the chosen address, then `next`. The select and result pages share the
// templates in includes/, given this config as `lookup`.
const addressLookup = (router, lookup) => {
  const resultsKey = lookup.name + '-lookup-results'
  const selectedKey = lookup.name + '-lookup-selected'
  const choiceField = lookup.name + '-address-choice'
  const locals = { lookup: { ...lookup, resultsKey, selectedKey, choiceField } }
  const renderSearch = (res, extra) =>
    res.render(view(lookup.search), { ...locals, ...extra })

  router.post(P + '/' + lookup.search, async (req, res) => {
    const d = req.session.data
    delete d[resultsKey]
    delete d[selectedKey]

    const postcode = d[lookup.searchFields.postcode]
    const building = d[lookup.searchFields.building]
    const v = validate([
      {
        field: lookup.searchFields.postcode,
        message: 'Enter a postcode',
        valid: filled(postcode)
      }
    ])
    if (!v.ok) return renderSearch(res, v)

    let addresses
    try {
      addresses = await findAddresses(postcode)
    } catch (err) {
      console.error('Address lookup failed for postcode ' + postcode, err)
      return renderSearch(res, serviceError(err))
    }

    if (filled(building)) addresses = filterByBuilding(addresses, building)
    if (addresses.length === 0) {
      return renderSearch(
        res,
        validate([
          {
            field: lookup.searchFields.postcode,
            message: 'No addresses found',
            valid: false
          }
        ])
      )
    }

    d[resultsKey] = addresses
    if (addresses.length === 1) {
      d[selectedKey] = addresses[0]
      return res.redirect(P + '/' + lookup.result)
    }
    res.redirect(P + '/' + lookup.select)
  })

  const selectTemplate = view('includes/address-select')

  router.get(P + '/' + lookup.select, (req, res) => {
    if (!req.session.data[resultsKey]) {
      return res.redirect(P + '/' + lookup.search)
    }
    res.render(selectTemplate, locals)
  })

  router.post(P + '/' + lookup.select, (req, res) => {
    const d = req.session.data
    const chosen = (d[resultsKey] || []).find((a) => a.uprn === d[choiceField])
    const v = validate([
      {
        field: choiceField,
        message: 'Select an address',
        valid: Boolean(chosen)
      }
    ])
    if (!v.ok) {
      return res.render(selectTemplate, { ...locals, ...v })
    }
    d[selectedKey] = chosen
    res.redirect(P + '/' + lookup.result)
  })

  router.get(P + '/' + lookup.result, (req, res) => {
    if (!req.session.data[selectedKey]) {
      return res.redirect(P + '/' + lookup.search)
    }
    res.render(view('includes/address-result'), locals)
  })

  router.post(P + '/' + lookup.result, (req, res) => {
    const d = req.session.data
    const address = d[selectedKey]
    if (!address) return res.redirect(P + '/' + lookup.search)
    const [line1, ...rest] = address.lines
    lookup.save(d, {
      line1,
      line2: rest.join(', '),
      town: address.town,
      postcode: address.postcode,
      country: address.country
    })
    lookup.next(req, res)
  })
}

module.exports = (router) => {
  router.get(P, (req, res) => res.redirect(P + '/start'))

  // The new service name, for version 1.5 only.
  router.use(P, (req, res, next) => {
    res.locals.serviceName = SERVICE_NAME
    next()
  })

  // A Change link's ?returnTo=check-answers is kept until its page is saved,
  // and until then Back goes to check answers too.
  router.use((req, res, next) => {
    const d = req.session.data
    if (req.path.startsWith(P) && d) {
      if (req.query.returnTo) d.returnTo = req.query.returnTo
      if (d.returnTo) res.locals.returnBackLink = P + '/' + d.returnTo
    }
    next()
  })

  // Back links on the activity pages follow the route taken, for POSTs too, so
  // a page shown again with errors keeps it.
  router.use((req, res, next) => {
    const d = req.session.data
    const page = req.path.startsWith(P + '/')
      ? req.path.slice(P.length + 1).replace(/\/$/, '')
      : ''
    const route = d ? activityRoute(d) : []
    if (route.includes(page)) {
      const index = route.indexOf(page)
      res.locals.pathBackLink =
        P + '/' + (index > 0 ? route[index - 1] : 'activities')
    }
    next()
  })

  // Starting again, or arriving at check answers, ends any Change.
  const endChange = (req, res, next) => {
    delete req.session.data.returnTo
    delete res.locals.returnBackLink
    next()
  }
  router.get(P + '/start', endChange)

  // --- Register or update ---------------------------------------------------
  router.post(P + '/register-or-update', (req, res) => {
    const answer = req.session.data['register-or-update']
    const v = validate([
      {
        field: 'register-or-update',
        message: 'Select what you would like to do',
        valid: filled(answer)
      }
    ])
    if (!v.ok) return res.render(view('register-or-update'), v)
    res.redirect(
      P + '/' + (answer === 'update' ? 'login-details' : 'contact-details')
    )
  })

  router.post(P + '/login-details', (req, res) => {
    const d = req.session.data
    const v = validate([
      {
        field: 'login-reference',
        message: 'Enter the registration reference number',
        valid: filled(d['login-reference'])
      },
      {
        field: 'login-email',
        message:
          'Enter the email address used when the registration was created',
        valid: filled(d['login-email'])
      }
    ])
    if (!v.ok) return res.render(view('login-details'), v)
    res.redirect(P + '/check-your-email')
  })

  router.get(P + '/update-registration-signin', (req, res) =>
    res.render(
      view('update-registration-signin'),
      updateSummary(req.session.data)
    )
  )
  router.get(P + '/registration-updated', (req, res) =>
    res.render(view('registration-updated'), updateSummary(req.session.data))
  )
  router.get(P + '/updated-registration.pdf', async (req, res, next) => {
    try {
      const pdf = await registrationPdf({
        serviceName: SERVICE_NAME,
        reference: REGISTRATION_REF,
        registeredOn: new Date(),
        ...updateSummary(req.session.data)
      })
      res
        .type('application/pdf')
        .attachment('registration-' + REGISTRATION_REF + '.pdf')
        .send(pdf)
    } catch (err) {
      next(err)
    }
  })

  // --- Contact details and email verification -------------------------------
  router.post(P + '/contact-details', (req, res) => {
    const v = validate(contactRules(req.session.data, 'contact'))
    if (!v.ok) return res.render(view('contact-details'), v)
    res.redirect(P + '/' + (consumeReturnTo(req) || 'check-your-email'))
  })

  // The link in the verification email, which the user researcher sends.
  // Updating users go on to sign in; new registrations to "verified".
  router.get(P + '/confirm-email', (req, res) => {
    const d = req.session.data
    const updating = d['register-or-update'] === 'update'
    if (!updating && !filled(d['contact-email'])) {
      Object.assign(d, SAMPLE_CONTACT)
    }
    d['email-verified'] = 'yes'
    res.redirect(
      P +
        '/' +
        (updating ? 'update-registration-signin' : 'verifcation-success')
    )
  })

  // After "verified", an email that already has a registration is asked what
  // to do. The sample contact's email stands in for one that does.
  router.get(P + '/after-verification', (req, res) => {
    const email = String(req.session.data['contact-email'] || '').toLowerCase()
    const exists = email === SAMPLE_CONTACT['contact-email']
    res.redirect(
      P + '/' + (exists ? 'register-existing-email' : 'business-name')
    )
  })

  router.post(P + '/register-existing-email', (req, res) => {
    const d = req.session.data
    const choice = d['existing-registration-choice']
    const v = validate([
      {
        field: 'existing-registration-choice',
        message: 'Select what you would like to do',
        valid: filled(choice)
      },
      {
        field: 'existing-registration-reference',
        message: 'Enter the registration reference number',
        valid:
          choice !== 'update' || filled(d['existing-registration-reference'])
      }
    ])
    if (!v.ok) return res.render(view('register-existing-email'), v)
    res.redirect(
      P +
        '/' +
        (choice === 'update' ? 'update-registration-signin' : 'business-name')
    )
  })

  // Requesting a new link: the fourth request in a session is refused.
  const MAX_LINK_REQUESTS = 3
  router.get(P + '/new-verification-link', (req, res) => {
    const d = req.session.data
    d['link-requests'] = Number(d['link-requests'] || 0) + 1
    res.redirect(
      P +
        '/' +
        (d['link-requests'] > MAX_LINK_REQUESTS
          ? 'too-many-requests'
          : 'check-your-email')
    )
  })

  // --- Business name and main address ---------------------------------------
  router.post(P + '/business-name', (req, res) => {
    const v = validate([
      {
        field: 'business-name',
        message: 'Enter your business or organisation name',
        valid: filled(req.session.data['business-name'])
      }
    ])
    if (!v.ok) return res.render(view('business-name'), v)
    res.redirect(P + '/' + (consumeReturnTo(req) || 'address-lookup'))
  })

  const afterMainAddress = (req, res) =>
    res.redirect(P + '/' + (consumeReturnTo(req) || 'activities'))

  addressLookup(router, {
    name: 'main',
    heading: 'What is the main address for your business or organisation?',
    search: 'address-lookup',
    select: 'address-lookup-select',
    result: 'address-lookup-result',
    manual: 'main-address',
    searchFields: { postcode: 'lookup-postcode', building: 'lookup-building' },
    save: saveMainAddress,
    next: afterMainAddress
  })

  router.post(P + '/main-address', (req, res) => {
    const d = req.session.data
    const v = validate(manualAddressRules(d, 'address'))
    if (!v.ok) return res.render(view('main-address'), v)
    saveMainAddress(d, addressFrom(d, 'address'))
    afterMainAddress(req, res)
  })

  router.post(P + '/address-international', (req, res) => {
    const v = validate([
      {
        field: 'international-address',
        message: 'Enter your business address',
        valid: filled(req.session.data['international-address'])
      }
    ])
    if (!v.ok) return res.render(view('address-international'), v)
    for (const field of addressFieldNames('address'))
      delete req.session.data[field]
    afterMainAddress(req, res)
  })

  // --- Business activities --------------------------------------------------
  router.post(P + '/activities', (req, res) => {
    const d = req.session.data
    const v = validate([
      {
        field: 'activities',
        message: 'Select which activities your organisation carries out',
        valid: activities(d).length > 0
      }
    ])
    if (!v.ok) return res.render(view('activities'), v)
    goNext(req, res, activityRoute(d))
  })

  // An activity page: check its `rules`, then on through the rest of the route.
  const activityPage = (page, rules) =>
    router.post(P + '/' + page, (req, res) => {
      const d = req.session.data
      const v = validate(rules(d))
      if (!v.ok) return res.render(view(page), v)
      goNext(req, res, routeAfter(d, page))
    })

  // --- Using PPPs -----------------------------------------------------------
  router.post(P + '/who-applies', (req, res) => {
    const d = req.session.data
    const v = validate([
      {
        field: 'who-applies',
        message: 'Select who mainly applies PPPs for your organisation',
        valid: filled(d['who-applies'])
      }
    ])
    if (!v.ok) return res.render(view('who-applies'), v)
    goNext(req, res, routeAfter(d, 'who-applies'))
  })

  activityPage('pro-third-party-address', (d) => [
    {
      field: 'third-party-name',
      message: 'Enter the business or company name',
      valid: filled(d['third-party-name'])
    },
    ...manualAddressRules(d, 'third-party')
  ])

  activityPage('sector', (d) => [
    {
      field: 'sector',
      message: 'Select a sector, or describe your work in the ‘Other’ box',
      valid: answered.sector(d)
    }
  ])

  for (const { page, field, message } of SUBSECTORS) {
    activityPage(page, (d) => [{ field, message, valid: answered[page](d) }])
  }

  // Optional, so there is nothing to check.
  activityPage('assurance-schemes', () => [])

  // --- Storage --------------------------------------------------------------
  activityPage('how-are-ppps-stored', (d) => [
    {
      field: 'store-applied',
      message: 'Select where the products are stored',
      valid: storedAt(d).length > 0
    },
    {
      field: 'store-applied',
      message:
        'Select where the products are stored, or select ‘We do not store PPPs’',
      valid: !(storedAt(d).includes(STORE_NONE) && storedAt(d).length > 1)
    }
  ])

  // The first option names the main address, GB or international.
  router.use(P + '/pro-storing-we-own', (req, res, next) => {
    res.locals.mainAddressLine = mainAddressLines(req.session.data)[0]
    next()
  })

  router.post(P + '/pro-storing-we-own', (req, res) => {
    const d = req.session.data
    const v = validate([
      {
        field: 'store-sites',
        message: 'Select which of your sites store PPPs',
        valid: storeSites(d).length > 0
      }
    ])
    if (!v.ok) return res.render(view('pro-storing-we-own'), v)
    // The first other address goes through the search before its summary.
    if (
      storeSites(d).includes(SITE_ANOTHER) &&
      storageAddresses(d).length === 0
    ) {
      return res.redirect(P + '/pro-store-own-other-address-search')
    }
    goNext(req, res, routeAfter(d, 'pro-storing-we-own'))
  })

  const toStorageSummary = (req, res) => {
    clearStorageForm(req.session.data)
    res.redirect(P + '/store-addanother-address')
  }

  addressLookup(router, {
    name: 'store',
    heading: 'Where is the location that the PPPs are stored?',
    search: 'pro-store-own-other-address-search',
    select: 'pro-store-own-other-address-select',
    result: 'pro-store-own-other-address-result',
    manual: 'pro-store-own-other-address-manual',
    searchFields: { postcode: 'store-postcode', building: 'store-building' },
    save: saveStorageAddress,
    next: toStorageSummary
  })

  // A new storage address starts from an empty form, unless a card's Change
  // link (?edit=<index>) opens that address. The kit has already copied the
  // session into res.locals.data, so both are updated.
  const startStorageForm = (req, res, next) => {
    const d = req.session.data
    const index = Number(req.query.edit)
    const address = storageAddresses(d)[index]
    const form = Object.fromEntries(
      STORAGE_FORM_FIELDS.map((f) => [f, undefined])
    )
    if (req.query.edit !== undefined && address) {
      setAddress(form, 'store', address)
      form['store-editing'] = index
    }
    for (const [field, value] of Object.entries(form)) {
      if (value === undefined) {
        delete d[field]
        delete res.locals.data[field]
      } else {
        d[field] = value
        res.locals.data[field] = value
      }
    }
    next()
  }
  router.get(P + '/pro-store-own-other-address-search', startStorageForm)
  router.get(P + '/pro-store-own-other-address-manual', startStorageForm)

  router.post(P + '/pro-store-own-other-address-manual', (req, res) => {
    const d = req.session.data
    const v = validate(manualAddressRules(d, 'store'))
    if (!v.ok) return res.render(view('pro-store-own-other-address-manual'), v)
    saveStorageAddress(d, addressFrom(d, 'store'))
    toStorageSummary(req, res)
  })

  router.get(P + '/store-addanother-address', (req, res, next) => {
    if (storageAddresses(req.session.data).length === 0) {
      return res.redirect(P + '/pro-store-own-other-address-search')
    }
    next()
  })

  router.get(P + '/store-addanother-address/remove/:index', (req, res) => {
    const d = req.session.data
    const list = [...storageAddresses(d)]
    list.splice(Number(req.params.index), 1)
    d['storage-addresses'] = list
    clearStorageForm(d)
    res.redirect(
      P +
        '/' +
        (list.length > 0 ? 'store-addanother-address' : 'pro-storing-we-own')
    )
  })

  router.post(P + '/store-addanother-address', (req, res) => {
    const d = req.session.data
    const v = validate([
      {
        field: 'add-another-address',
        message: 'Select yes if you want to add another address',
        valid: filled(d['add-another-address'])
      }
    ])
    if (!v.ok) return res.render(view('store-addanother-address'), v)
    const addAnother = d['add-another-address'] === 'Yes'
    delete d['add-another-address']
    if (addAnother)
      return res.redirect(P + '/pro-store-own-other-address-search')
    goNext(req, res, routeAfter(d, 'store-addanother-address'))
  })

  activityPage('pro-store-third-party-contact', (d) => {
    const [name, ...rest] = contactRules(d, 'store-3p')
    return [
      name,
      {
        field: 'store-3p-business',
        message: 'Enter the business name',
        valid: filled(d['store-3p-business'])
      },
      ...rest
    ]
  })

  activityPage('ppp-quantity-bands', (d) => [
    {
      field: 'quantity',
      message:
        'Select the quantity of PPPs or adjuvants you use in a typical year',
      valid: filled(d.quantity)
    }
  ])

  // --- Selling amateur PPPs -------------------------------------------------
  activityPage('sell-amateur-quantity', (d) => [
    {
      field: 'sell-amateur-quantity',
      message: 'Enter the estimated sales value',
      valid: filled(d['sell-amateur-quantity'])
    }
  ])

  const afterHeadOffice = (req, res) =>
    goNext(
      req,
      res,
      routeAfter(req.session.data, 'sell-amateur-head-office-lookup-search')
    )

  addressLookup(router, {
    name: 'head-office',
    heading: 'What is the address for your head office?',
    search: 'sell-amateur-head-office-lookup-search',
    select: 'sell-amateur-head-office-address-select',
    result: 'sell-amateur-head-office-address-lookup-result',
    manual: 'sell-amateur-head-office-manual-address',
    searchFields: {
      postcode: 'head-office-lookup-postcode',
      building: 'head-office-lookup-building'
    },
    save: (d, address) => setAddress(d, 'head-office', address),
    next: afterHeadOffice
  })

  router.post(P + '/sell-amateur-head-office-manual-address', (req, res) => {
    const d = req.session.data
    const v = validate(manualAddressRules(d, 'head-office'))
    if (!v.ok)
      return res.render(view('sell-amateur-head-office-manual-address'), v)
    afterHeadOffice(req, res)
  })

  // --- Check answers, confirmation and the PDF ------------------------------
  router.get(P + '/check-answers', endChange, (req, res) => {
    const d = req.session.data
    const route = activityRoute(d)
    res.render(view('check-answers'), {
      ...registrationSummary(d),
      cyaBack: P + '/' + (route[route.length - 1] || 'activities')
    })
  })

  // The registration date is when it was submitted, however often it's
  // downloaded.
  // One success page per Figma flow: seller only, professional user only, or
  // both activities.
  const successPage = (d) => {
    const using = activities(d).includes('using')
    const selling = activities(d).includes('selling')
    if (using && selling) return 'success-combined'
    return using ? 'pro-registration-success' : 'registration-success'
  }

  router.post(P + '/check-answers', (req, res) => {
    req.session.data['registered-on'] = new Date().toISOString()
    res.redirect(P + '/' + successPage(req.session.data))
  })

  for (const page of [
    'registration-success',
    'pro-registration-success',
    'success-combined'
  ]) {
    router.get(P + '/' + page, (req, res) =>
      res.render(view(page), { registrationRef: REGISTRATION_REF })
    )
  }

  router.get(P + '/confirmation', (req, res) =>
    res.render(view('confirmation'), { registrationRef: REGISTRATION_REF })
  )

  router.get(P + '/registration.pdf', async (req, res, next) => {
    try {
      const pdf = await registrationPdf({
        serviceName: SERVICE_NAME,
        reference: REGISTRATION_REF,
        registeredOn: new Date(req.session.data['registered-on'] || Date.now()),
        ...registrationSummary(req.session.data)
      })
      res
        .type('application/pdf')
        .attachment('registration-' + REGISTRATION_REF + '.pdf')
        .send(pdf)
    } catch (err) {
      next(err)
    }
  })

  // --- Pages generated from Figma (cdp-prototype-ai); check each before keeping ---
  for (const page of [
    'update-contact-details-name',
    'update-contact-details-job-title-2',
    'update-contact-details-phone-2',
    'update-contact-details-email'
  ]) {
    router.get(P + '/' + page, (req, res) =>
      res.render(view(page), updatePageData(req.session.data, page))
    )
  }

  router.get(P + '/delete-registration', (req, res) =>
    res.render(view('delete-registration'), updatePageData(req.session.data))
  )

  router.post(P + '/update-contact-details-name', (req, res) => {
    const v = validate([
      {
        field: "update-contact-details-name",
        message: "Enter your answer",
        valid: filled(req.session.data["update-contact-details-name"])
      }
    ])
    if (!v.ok)
      return res.render(view('update-contact-details-name'), {
        ...v,
        ...updatePageData(req.session.data, 'update-contact-details-name')
      })
    res.redirect(P + '/registration-updated')
  })

  router.post(P + '/archive-update-contact-details-name-2', (req, res) => {
    const v = validate([
      {
        field: "archive-update-contact-details-name-2",
        message: "Enter your answer",
        valid: filled(req.session.data["archive-update-contact-details-name-2"])
      }
    ])
    if (!v.ok) return res.render(view('archive-update-contact-details-name-2'), v)
    res.redirect(P + '/registration-updated')
  })

  // Job title is optional, as on the register journey.
  router.post(P + '/update-contact-details-job-title-2', (req, res) =>
    res.redirect(P + '/registration-updated')
  )

  router.post(P + '/update-contact-details-phone-2', (req, res) => {
    const v = validate([
      {
        field: "update-contact-details-phone-2",
        message: "Enter your answer",
        valid: filled(req.session.data["update-contact-details-phone-2"])
      }
    ])
    if (!v.ok)
      return res.render(view('update-contact-details-phone-2'), {
        ...v,
        ...updatePageData(req.session.data, 'update-contact-details-phone-2')
      })
    res.redirect(P + '/registration-updated')
  })

  router.post(P + '/update-contact-details-email', (req, res) => {
    const v = validate([
      {
        field: "update-contact-details-email",
        message: "Enter your answer",
        valid: filled(req.session.data["update-contact-details-email"])
      }
    ])
    if (!v.ok)
      return res.render(view('update-contact-details-email'), {
        ...v,
        ...updatePageData(req.session.data, 'update-contact-details-email')
      })
    res.redirect(P + '/registration-updated')
  })

  router.post(P + '/archive-update-contact-details-email-2', (req, res) => {
    const v = validate([
      {
        field: "archive-update-contact-details-email-2",
        message: "Enter your answer",
        valid: filled(req.session.data["archive-update-contact-details-email-2"])
      }
    ])
    if (!v.ok) return res.render(view('archive-update-contact-details-email-2'), v)
    res.redirect(P + '/registration-updated')
  })

  router.post(P + '/cookies-page', (req, res) => {
    const v = validate([
      {
        field: "cookies-page",
        message: "Select an option",
        valid: filled(req.session.data["cookies-page"])
      }
    ])
    if (!v.ok) return res.render(view('cookies-page'), v)
    res.redirect(P + '/cookies-page')
  })

}
