/** Two-letter regions where PC Game Pass has a catalogue, asked on 2026-12-30. */
export const MARKETS: readonly string[] = [
  'AE', 'AL', 'AR', 'AT', 'AU', 'BA', 'BE', 'BG', 'BH', 'BO', 'BR', 'CA', 'CH', 'CL', 'CO', 'CR', 'CY', 'CZ', 'DE', 'DK', 'DZ', 'EC', 'EE', 'EG',
  'ES', 'FI', 'FR', 'GB', 'GE', 'GR', 'GT', 'HK', 'HN', 'HR', 'HU', 'ID', 'IE', 'IL', 'IN', 'IS', 'IT', 'JP', 'KR', 'KW', 'LI', 'LT', 'LU', 'LV',
  'LY', 'MA', 'MD', 'ME', 'MK', 'MT', 'MX', 'MY', 'NI', 'NL', 'NO', 'NZ', 'OM', 'PA', 'PE', 'PH', 'PL', 'PT', 'PY', 'QA', 'RO', 'RS', 'RU', 'SA',
  'SE', 'SG', 'SI', 'SK', 'SV', 'TH', 'TN', 'TR', 'TW', 'UA', 'US', 'UY', 'VN', 'ZA'
]

/** All that versions before 0.11.1 had. Anywhere else, they silently took the US. */
export const FIRST_MARKETS: readonly string[] = [
  'AR', 'AU', 'AT', 'BE', 'BR', 'CA', 'CL', 'CO', 'CZ', 'DK', 'FI', 'FR', 'DE', 'GR', 'HK', 'HU', 'IN', 'IE', 'IL', 'IT',
  'JP', 'KR', 'MX', 'NL', 'NZ', 'NO', 'PL', 'PT', 'SA', 'SG', 'SK', 'ZA', 'ES', 'SE', 'CH', 'TW', 'TR', 'AE', 'GB', 'US'
]

/** Steam has prices for these too. */
export const PRICE_REGIONS: readonly string[] = [
  ...MARKETS,
  'AD', 'AF', 'AG', 'AI', 'AM', 'AO', 'AS', 'AW', 'AX', 'AZ', 'BB', 'BD', 'BF', 'BI', 'BJ', 'BM', 'BN', 'BS', 'BT', 'BW', 'BY', 'BZ', 'CC', 'CD',
  'CF', 'CG', 'CI', 'CK', 'CM', 'CN', 'CV', 'CX', 'DJ', 'DM', 'DO', 'EH', 'ER', 'ET', 'FJ', 'FK', 'FM', 'FO', 'GA', 'GD', 'GF', 'GG', 'GH', 'GI',
  'GL', 'GM', 'GN', 'GP', 'GQ', 'GU', 'GW', 'GY', 'HT', 'IM', 'IO', 'IQ', 'JE', 'JM', 'JO', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KY', 'KZ', 'LA',
  'LB', 'LC', 'LK', 'LR', 'LS', 'MC', 'MG', 'MH', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MU', 'MV', 'MW', 'MZ', 'NA', 'NC', 'NE', 'NF',
  'NG', 'NP', 'NR', 'NU', 'PF', 'PG', 'PK', 'PM', 'PN', 'PR', 'PS', 'PW', 'RE', 'RW', 'SB', 'SC', 'SD', 'SH', 'SJ', 'SL', 'SM', 'SN', 'SO', 'SR',
  'ST', 'SY', 'SZ', 'TC', 'TD', 'TG', 'TJ', 'TK', 'TL', 'TM', 'TO', 'TT', 'TV', 'TZ', 'UG', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VU', 'WF', 'WS',
  'YE', 'YT', 'ZM', 'ZW'
]

/** The European Central Bank gives a rate for these every working day. */
export const CURRENCIES: readonly string[] = [
  'AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MXN',
  'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'ZAR'
]
