___TERMS_OF_SERVICE___

By creating or modifying this file you agree to Google Tag Manager's Community
Template Gallery Developer Terms of Service available at
https://developers.google.com/tag-manager/gallery-tos (or such other URL as
Google may provide), as modified from time to time.

___INFO___

{
  "type": "TAG",
  "id": "cvt_temp_public_id",
  "version": 1,
  "securityGroups": [],
  "containerContexts": ["WEB"],
  "displayName": "Vane",
  "description": "Install Vane and forward selected data layer values as custom event properties.",
  "categories": [
    "ANALYTICS"
  ]
}

___TEMPLATE_PARAMETERS___

[
  {
    "type": "TEXT",
    "name": "installation",
    "displayName": "Vane installation origin",
    "valueHint": "https://analytics.example.com",
    "valueValidators": [
      {
        "type": "NON_EMPTY"
      }
    ]
  },
  {
    "type": "TEXT",
    "name": "siteId",
    "displayName": "Vane site ID",
    "help": "Copy the site ID from Vane Settings.",
    "valueValidators": [
      {
        "type": "NON_EMPTY"
      }
    ]
  },
  {
    "type": "SELECT",
    "name": "tagMode",
    "displayName": "Tag action",
    "macrosInSelect": false,
    "selectItems": [
      {
        "value": "install",
        "displayValue": "Install and track pageviews"
      },
      {
        "value": "event",
        "displayValue": "Send a custom event"
      }
    ],
    "defaultValue": "install",
    "simpleValueType": true
  },
  {
    "type": "TEXT",
    "name": "eventName",
    "displayName": "Vane event name",
    "valueHint": "Purchase",
    "enablingConditions": [
      {
        "paramName": "tagMode",
        "paramValue": "event",
        "type": "EQUALS"
      }
    ],
    "valueValidators": [
      {
        "type": "NON_EMPTY"
      }
    ]
  },
  {
    "type": "SIMPLE_TABLE",
    "name": "properties",
    "displayName": "Event properties",
    "simpleTableColumns": [
      {
        "type": "TEXT",
        "name": "name",
        "displayName": "Vane property",
        "valueHint": "currency"
      },
      {
        "type": "TEXT",
        "name": "value",
        "displayName": "Value or Data Layer Variable"
      }
    ],
    "enablingConditions": [
      {
        "paramName": "tagMode",
        "paramValue": "event",
        "type": "EQUALS"
      }
    ]
  },
  {
    "type": "TEXT",
    "name": "revenueAmount",
    "displayName": "Revenue amount",
    "help": "For an event that brings money, the Data Layer Variable holding its amount, such as ecommerce.value. A goal with revenue counts only events that carry an amount in the goal's currency.",
    "enablingConditions": [
      {
        "paramName": "tagMode",
        "paramValue": "event",
        "type": "EQUALS"
      }
    ]
  },
  {
    "type": "TEXT",
    "name": "revenueCurrency",
    "displayName": "Revenue currency",
    "valueHint": "EUR",
    "help": "A three-letter currency code or the Data Layer Variable holding it, such as ecommerce.currency.",
    "enablingConditions": [
      {
        "paramName": "tagMode",
        "paramValue": "event",
        "type": "EQUALS"
      }
    ]
  },
  {
    "type": "TEXT",
    "name": "orderId",
    "displayName": "Order ID",
    "help": "The Data Layer Variable holding the order's number, such as ecommerce.transaction_id. Vane then counts the order once, however often its page is loaded. Without it, loading the page again counts the revenue again.",
    "enablingConditions": [
      {
        "paramName": "tagMode",
        "paramValue": "event",
        "type": "EQUALS"
      }
    ]
  }
]

___SANDBOXED_JS_FOR_WEB_TEMPLATE___

const addConsentListener = require('addConsentListener');
const callInWindow = require('callInWindow');
const copyFromWindow = require('copyFromWindow');
const getType = require('getType');
const injectScript = require('injectScript');
const isConsentGranted = require('isConsentGranted');
const makeNumber = require('makeNumber');
const parseUrl = require('parseUrl');
const queryPermission = require('queryPermission');
const setInWindow = require('setInWindow');

const origin = getType(data.installation) === 'string' ? parseUrl(data.installation) : undefined;
const siteId = data.siteId;
const isEvent = data.tagMode === 'event';
const name = isEvent && getType(data.eventName) === 'string' ? data.eventName.trim() : '';
const within = (word, alphabet) => word.split('').every(char => alphabet.indexOf(char) !== -1);
const letters = 'abcdefghijklmnopqrstuvwxyz';
const propertyChars = letters + '0123456789_-';
if (!origin || origin.protocol !== 'https:' || origin.username || origin.password ||
    (origin.pathname && origin.pathname !== '/') || origin.search || origin.hash ||
    getType(siteId) !== 'string' || !siteId.length || siteId.length > 80 ||
    !within(siteId, propertyChars + letters.toUpperCase()) ||
    (data.tagMode !== 'install' && !isEvent) ||
    (isEvent && (!name || name.length > 60 || name === 'pageview'))) {
  data.gtmOnFailure();
  return;
}

const url = origin.origin + '/vane.js?gtm=' + siteId;
if (!queryPermission('inject_script', url)) {
  data.gtmOnFailure();
  return;
}

const consentType = 'analytics_storage';
const configKey = 'vaneGtmConfig';
const callback = 'vaneGtm';
const granted = isConsentGranted(consentType);
let config = copyFromWindow(configKey);
if (config && config.src !== url) {
  data.gtmOnFailure();
  return;
}

// An event tag can run before the pageview tag. Either can initialize the same site.
if (!config) {
  config = {src: url, analytics: granted};
  if (!setInWindow(configKey, config)) {
    data.gtmOnFailure();
    return;
  }
  addConsentListener(consentType, (type, allowed) => {
    if (allowed) return;
    setInWindow(configKey, {src: url, analytics: false}, true);
    callInWindow(callback, url);
  });
}

if (isEvent && (!granted || !config.analytics)) {
  data.gtmOnSuccess();
  return;
}
const props = {};
if (isEvent) {
  (data.properties || []).slice(0, 30).forEach(row => {
    const key = row.name;
    const value = row.value;
    if (getType(key) !== 'string' || !key.length || key.length > 40 ||
        !within(key, propertyChars) || key === '__proto__') return;
    const type = getType(value);
    if ((type === 'string' && value.length <= 100 && value.trim()) ||
        (type === 'number' && value - value === 0)) props[key] = value;
  });
}
// Shops push an amount as a number or as text such as "42.00". Without both parts the event goes without revenue.
let options;
const amountType = getType(data.revenueAmount);
if (isEvent && (amountType === 'number' || (amountType === 'string' && data.revenueAmount.trim())) &&
    getType(data.revenueCurrency) === 'string') {
  const amount = makeNumber(data.revenueAmount), currency = data.revenueCurrency.trim().toUpperCase();
  if (amount - amount === 0 && amount >= 0 && currency.length === 3 && within(currency, letters.toUpperCase())) {
    options = {revenue: {amount: amount, currency: currency}};
    // An order ID Vane cannot read is left out, so its revenue still counts.
    const idType = getType(data.orderId);
    const orderId = idType === 'number' || idType === 'string' ? ('' + data.orderId).trim() : '';
    if (orderId.length && orderId.length <= 128 &&
        within(orderId, propertyChars + letters.toUpperCase() + '#/.:+')) options.orderId = orderId;
  }
}

injectScript(url, () => {
  const current = copyFromWindow(configKey);
  if (isEvent && current && current.src === url && current.analytics && isConsentGranted(consentType)) {
    if (options) callInWindow(callback, url, name, props, options);
    else callInWindow(callback, url, name, props);
  }
  data.gtmOnSuccess();
}, data.gtmOnFailure, url);

___WEB_PERMISSIONS___

[
  {
    "instance": {
      "key": {
        "publicId": "inject_script",
        "versionId": "1"
      },
      "param": [
        {
          "key": "urls",
          "value": {
            "type": 2,
            "listItem": [
              {
                "type": 1,
                "string": "https://analytics.example.com/vane.js*"
              }
            ]
          }
        }
      ]
    },
    "clientAnnotations": {
      "isEditedByUser": true
    },
    "isRequired": true
  },
  {
    "instance": {
      "key": {
        "publicId": "access_globals",
        "versionId": "1"
      },
      "param": [
        {
          "key": "keys",
          "value": {
            "type": 2,
            "listItem": [
              {
                "type": 3,
                "mapKey": [
                  {
                    "type": 1,
                    "string": "key"
                  },
                  {
                    "type": 1,
                    "string": "read"
                  },
                  {
                    "type": 1,
                    "string": "write"
                  },
                  {
                    "type": 1,
                    "string": "execute"
                  }
                ],
                "mapValue": [
                  {
                    "type": 1,
                    "string": "vaneGtmConfig"
                  },
                  {
                    "type": 8,
                    "boolean": true
                  },
                  {
                    "type": 8,
                    "boolean": true
                  },
                  {
                    "type": 8,
                    "boolean": false
                  }
                ]
              },
              {
                "type": 3,
                "mapKey": [
                  {
                    "type": 1,
                    "string": "key"
                  },
                  {
                    "type": 1,
                    "string": "read"
                  },
                  {
                    "type": 1,
                    "string": "write"
                  },
                  {
                    "type": 1,
                    "string": "execute"
                  }
                ],
                "mapValue": [
                  {
                    "type": 1,
                    "string": "vaneGtm"
                  },
                  {
                    "type": 8,
                    "boolean": false
                  },
                  {
                    "type": 8,
                    "boolean": false
                  },
                  {
                    "type": 8,
                    "boolean": true
                  }
                ]
              }
            ]
          }
        }
      ]
    },
    "clientAnnotations": {
      "isEditedByUser": true
    },
    "isRequired": true
  },
  {
    "instance": {
      "key": {
        "publicId": "access_consent",
        "versionId": "1"
      },
      "param": [
        {
          "key": "consentTypes",
          "value": {
            "type": 2,
            "listItem": [
              {
                "type": 3,
                "mapKey": [
                  {
                    "type": 1,
                    "string": "consentType"
                  },
                  {
                    "type": 1,
                    "string": "read"
                  },
                  {
                    "type": 1,
                    "string": "write"
                  }
                ],
                "mapValue": [
                  {
                    "type": 1,
                    "string": "analytics_storage"
                  },
                  {
                    "type": 8,
                    "boolean": true
                  },
                  {
                    "type": 8,
                    "boolean": false
                  }
                ]
              }
            ]
          }
        }
      ]
    },
    "clientAnnotations": {
      "isEditedByUser": true
    },
    "isRequired": true
  }
]
