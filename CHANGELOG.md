# Changelog

## [0.6.0](https://github.com/Cadenway/cadenway-identity-service/compare/v0.5.0...v0.6.0) (2026-12-11)


### Features

* **auth:** add the desktop sign-in handoff ([#66](https://github.com/Cadenway/cadenway-identity-service/issues/66)) ([ad596c1](https://github.com/Cadenway/cadenway-identity-service/commit/ad596c1d304ba58ce93d1b0df5ef529fbbc54e4b))
* **auth:** approve the desktop sign-in handoff through the company sso ([#68](https://github.com/Cadenway/cadenway-identity-service/issues/68)) ([45dd57f](https://github.com/Cadenway/cadenway-identity-service/commit/45dd57f2b1f87bb4251c19fc32d547bfb24bbc29))

## [0.5.0](https://github.com/Cadenway/cadenway-identity-service/compare/v0.4.0...v0.5.0) (2026-12-10)


### Features

* **auth:** re-authenticate company sso accounts at their identity provider ([#61](https://github.com/Cadenway/cadenway-identity-service/issues/61)) ([2090549](https://github.com/Cadenway/cadenway-identity-service/commit/2090549d08fe54e84df43eec92c92eb141359026))
* **auth:** refuse a stale sso re-authentication start by its attempt sequence ([#64](https://github.com/Cadenway/cadenway-identity-service/issues/64)) ([8bbd920](https://github.com/Cadenway/cadenway-identity-service/commit/8bbd920ce3146fd8e9e4cf9d5aca292f167c7da5))
* **auth:** refuse the sso re-authentication start when no saml link passes the membership check ([#63](https://github.com/Cadenway/cadenway-identity-service/issues/63)) ([8558865](https://github.com/Cadenway/cadenway-identity-service/commit/8558865604a321dd2ee2cdcd9541277313d26021))

## [0.4.0](https://github.com/Cadenway/cadenway-identity-service/compare/v0.3.0...v0.4.0) (2026-12-08)


### Features

* **accounts:** accept more status message icons ([#58](https://github.com/Cadenway/cadenway-identity-service/issues/58)) ([963bf0e](https://github.com/Cadenway/cadenway-identity-service/commit/963bf0e90f4e95387390dd1f4ee895524608fbdc))
* **accounts:** add the security of the account ([#31](https://github.com/Cadenway/cadenway-identity-service/issues/31)) ([79be172](https://github.com/Cadenway/cadenway-identity-service/commit/79be1726f470459d6b8aff796531c319094abdbc))
* **accounts:** add two-step verification and the organization authentication policy ([#32](https://github.com/Cadenway/cadenway-identity-service/issues/32)) ([88d63f4](https://github.com/Cadenway/cadenway-identity-service/commit/88d63f4d40c50398c27d8bb8d3fb0c7a09011f26))
* **accounts:** create accounts with GitHub sign-up ([#57](https://github.com/Cadenway/cadenway-identity-service/issues/57)) ([87d858c](https://github.com/Cadenway/cadenway-identity-service/commit/87d858c30cb0364120f27c75ebf6d8a37bc74cfe))
* **accounts:** create the account in the language of its sign-up ([#55](https://github.com/Cadenway/cadenway-identity-service/issues/55)) ([28e1596](https://github.com/Cadenway/cadenway-identity-service/commit/28e159628674530bb424995f126c02b459a8186c))
* **accounts:** link sign-in providers to an account ([#53](https://github.com/Cadenway/cadenway-identity-service/issues/53)) ([3c1362d](https://github.com/Cadenway/cadenway-identity-service/commit/3c1362d727c597929a19255963b6994f8116cefc))
* **accounts:** look up the status messages of member accounts for the gateway ([#45](https://github.com/Cadenway/cadenway-identity-service/issues/45)) ([4e19dbc](https://github.com/Cadenway/cadenway-identity-service/commit/4e19dbcc5a64efb81cf3ce3df1850905cff97827))
* **accounts:** look up the status messages of member accounts for the gateway ([#45](https://github.com/Cadenway/cadenway-identity-service/issues/45)) ([a36929e](https://github.com/Cadenway/cadenway-identity-service/commit/a36929e3e1d34952c087067547b2a3d69341eb30))
* **accounts:** read the verified address for billing-service ([#49](https://github.com/Cadenway/cadenway-identity-service/issues/49)) ([3cc1fb1](https://github.com/Cadenway/cadenway-identity-service/commit/3cc1fb1739a724fb78b971296f07c9d6642914a7))
* **accounts:** store and serve the status message of an account ([#43](https://github.com/Cadenway/cadenway-identity-service/issues/43)) ([ff7d6c4](https://github.com/Cadenway/cadenway-identity-service/commit/ff7d6c49c9e5a75408dba7ddc8683748a10730e2))
* **accounts:** store the account preferences ([#47](https://github.com/Cadenway/cadenway-identity-service/issues/47)) ([f6789d7](https://github.com/Cadenway/cadenway-identity-service/commit/f6789d7ad80e6dfd9f7bfbf30e565828a3b12c89))
* add the organization context, personal api tokens and the profile update ([#27](https://github.com/Cadenway/cadenway-identity-service/issues/27)) ([d980968](https://github.com/Cadenway/cadenway-identity-service/commit/d980968e7db9a01cf4d3835847070ef9b9259bed))
* answer recent authentication and apply ownership transfers ([#48](https://github.com/Cadenway/cadenway-identity-service/issues/48)) ([eb8a8c9](https://github.com/Cadenway/cadenway-identity-service/commit/eb8a8c9308c59015730bbfdd091b53d53277b876))
* **auth:** verify passwordless oauth sessions by email ([#59](https://github.com/Cadenway/cadenway-identity-service/issues/59)) ([6446e4f](https://github.com/Cadenway/cadenway-identity-service/commit/6446e4f688dec2901a9cb89f8bb2e8f271739c9e))
* follow the deletion of an organization ([#50](https://github.com/Cadenway/cadenway-identity-service/issues/50)) ([9644621](https://github.com/Cadenway/cadenway-identity-service/commit/96446216b985ebfa6a4f7cf7605b6f013e14fc93))
* **identity:** bind federated sign-in to current membership ([#37](https://github.com/Cadenway/cadenway-identity-service/issues/37)) ([26d4d02](https://github.com/Cadenway/cadenway-identity-service/commit/26d4d02f8b32cf97e25e9245196992e70bda2485))
* **identity:** issue and redeem single-use realtime tickets ([#34](https://github.com/Cadenway/cadenway-identity-service/issues/34)) ([e169b60](https://github.com/Cadenway/cadenway-identity-service/commit/e169b60586bf0d223c2e52a98e95aa577422cc05))
* **identity:** reserve and manage account avatars ([#35](https://github.com/Cadenway/cadenway-identity-service/issues/35)) ([312877a](https://github.com/Cadenway/cadenway-identity-service/commit/312877a9339e33c709ae313eb5f1b066ecb47f21))
* **identity:** resolve current verified activity email recipients ([#36](https://github.com/Cadenway/cadenway-identity-service/issues/36)) ([8fb38fe](https://github.com/Cadenway/cadenway-identity-service/commit/8fb38fe34018fddbe5140c3b1162c03b36a2c12d))
* **sessions:** record member activity on marked introspections ([#51](https://github.com/Cadenway/cadenway-identity-service/issues/51)) ([0c5f688](https://github.com/Cadenway/cadenway-identity-service/commit/0c5f688ba5db9fe498075383d20180f9b7fb013c))


### Bug Fixes

* **accounts:** close the review follow-ups of linked sign-in providers ([#54](https://github.com/Cadenway/cadenway-identity-service/issues/54)) ([4bbcbe1](https://github.com/Cadenway/cadenway-identity-service/commit/4bbcbe167d8e251eb1ddbccd5c17788004598a0a))
* **accounts:** confirm durable account deletion before erasure ([#40](https://github.com/Cadenway/cadenway-identity-service/issues/40)) ([b864af8](https://github.com/Cadenway/cadenway-identity-service/commit/b864af8ba17c12400d2e544c4f6743e2aa051b67))
* **accounts:** resolve the first midnight and require a visible status text ([#44](https://github.com/Cadenway/cadenway-identity-service/issues/44)) ([e35fdda](https://github.com/Cadenway/cadenway-identity-service/commit/e35fdda3c09b251306fc05cdfa8fecbb728cebb0))
* **auth:** answer the reauthentication methods of the account on every guarded route ([#60](https://github.com/Cadenway/cadenway-identity-service/issues/60)) ([ed4ac61](https://github.com/Cadenway/cadenway-identity-service/commit/ed4ac613ca78cbfe21c251945ecd206910c48345))
* **deploy:** pass the social sign-in configuration to the container ([#52](https://github.com/Cadenway/cadenway-identity-service/issues/52)) ([2fe4ce7](https://github.com/Cadenway/cadenway-identity-service/commit/2fe4ce7a2afface0ac315445c8c449f0504deb1f))
* **identity:** retire inactive authentication counters ([#39](https://github.com/Cadenway/cadenway-identity-service/issues/39)) ([10fb5fd](https://github.com/Cadenway/cadenway-identity-service/commit/10fb5fdd6ab538c512798630867b3154f56faeaa))
* **identity:** revoke reset links after a password change ([#38](https://github.com/Cadenway/cadenway-identity-service/issues/38)) ([0b9f265](https://github.com/Cadenway/cadenway-identity-service/commit/0b9f265aac34c8c9c3f9a01816837c1918b0fbb6))
* **memberships:** keep retrying member events for a day and adopt the kit contract codes ([#29](https://github.com/Cadenway/cadenway-identity-service/issues/29)) ([c0b685d](https://github.com/Cadenway/cadenway-identity-service/commit/c0b685d4e5f335d9984357bdf7d0cf125128dbc2))

## [0.3.0](https://github.com/Cadenway/cadenway-identity-service/compare/v0.2.0...v0.3.0) (2026-11-16)


### Features

* add the accounts and sessions of the auth walking skeleton ([#21](https://github.com/Cadenway/cadenway-identity-service/issues/21)) ([5c0d181](https://github.com/Cadenway/cadenway-identity-service/commit/5c0d181cd82477af41321c2270d286b77f571ed9))
* wire messaging and the outbox onto nest-common 0.3.0 ([#19](https://github.com/Cadenway/cadenway-identity-service/issues/19)) ([13571b9](https://github.com/Cadenway/cadenway-identity-service/commit/13571b934f76098cca9edfc6c6618a936dcb34cf))


### Bug Fixes

* **accounts:** bind the sign-up verification to the password of the latest sign-up ([#22](https://github.com/Cadenway/cadenway-identity-service/issues/22)) ([cae53b6](https://github.com/Cadenway/cadenway-identity-service/commit/cae53b6e4ef3fe1ce38aff73fecb519fa2a3f54f))
* **deploy:** keep the migrator url out of the running service ([#23](https://github.com/Cadenway/cadenway-identity-service/issues/23)) ([feca419](https://github.com/Cadenway/cadenway-identity-service/commit/feca419caf9a4b5321257b7dab2a5db9e45b3e1c))

## [0.2.0](https://github.com/Cadenway/cadenway-identity-service/compare/v0.1.0...v0.2.0) (2026-11-15)


### Features

* wire the service onto the published service kit ([#16](https://github.com/Cadenway/cadenway-identity-service/issues/16)) ([dc7f818](https://github.com/Cadenway/cadenway-identity-service/commit/dc7f8189ed3a107feccabcd099afd184f3398d03))

## 0.1.0 (2026-11-12)


### Bug Fixes

* **deploy:** sign the deploy commits with the bot's noreply address ([#3](https://github.com/Cadenway/cadenway-identity-service/issues/3)) ([d2f41d6](https://github.com/Cadenway/cadenway-identity-service/commit/d2f41d61c490ba55978535ff767f53e1ff197620))
