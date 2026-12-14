import React from 'react';
import Layout from '../../components/Layout/Layout.js';
import AbandonedBikes from './AbandonedBikes.js';
import notFoundAction from '../not-found/index.js';

async function action({ commitHash, sessionPresent, enableAbandonedBikes }) {
  if (!enableAbandonedBikes) {
    return notFoundAction();
  }

  return {
    title: 'Report an abandoned bike',
    chunks: ['abandoned-bikes'],
    component: (
      <Layout>
        <AbandonedBikes
          commitHash={commitHash}
          initialLoggedIn={Boolean(sessionPresent)}
        />
      </Layout>
    ),
  };
}

export default action;
