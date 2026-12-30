import nock from 'nock';

// Runs in every test file (jest `setupFiles`). Blocking in globalSetup alone
// does not reach the environments that tests run in.
nock.disableNetConnect();
nock.enableNetConnect('127.0.0.1');
