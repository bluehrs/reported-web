import React from 'react';
import PropTypes from 'prop-types';
import axios from 'axios';
import exifr from 'exifr/dist/full.umd.js';
import withStyles from 'isomorphic-style-loader/withStyles';
import CommitFooter from '../../components/CommitFooter.js';
import formatGeosearchAddress from '../../formatGeosearchAddress.js';
import selectGeosearchFeature from '../../selectGeosearchFeature.js';
import {
  BIKE_LOCATIONS,
  CHAINED_TO,
  CONDITIONS,
  MAX_COLOR_BRAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_PHOTO_BYTES,
  MIN_CONDITIONS,
  NYC311_FORM_URL,
  PART_STATUSES,
  PARTS,
} from '../../abandonedBikes/constants.js';
import reportText, {
  toDateTimeLocal,
} from '../../abandonedBikes/reportText.js';
import s from './AbandonedBikes.css';

// The style of each status in the part check. A part that is present gets
// none.
const PART_STATUS_CLASSES = {
  missing: s['part-missing'],
  damaged: s['part-damaged'],
  not_visible: s['part-not-visible'],
};

const errorMessage = error =>
  error?.response?.data?.error?.message ||
  (typeof error?.response?.data?.error === 'string'
    ? error.response.data.error
    : null) ||
  error?.message ||
  'Something went wrong.';

// The fields a photo can fill, empty. A new photo starts a new report.
const EMPTY_REPORT = {
  dateObserved: '',
  description: '',
  recurring: false,
  bikeLocation: '',
  chainedTo: '',
  conditions: [],
  colorBrand: '',
  address: '',
};

const isEmpty = value =>
  Array.isArray(value) ? value.length === 0 : !value && value !== false;

class AbandonedBikes extends React.Component {
  static propTypes = {
    commitHash: PropTypes.string.isRequired,
    initialLoggedIn: PropTypes.bool.isRequired,
    requireLogin: PropTypes.bool.isRequired,
  };

  constructor(props) {
    super(props);
    this.state = {
      loggedIn: props.initialLoggedIn,
      email: '',
      password: '',
      isLoggingIn: false,
      loginError: null,

      photoFile: null,
      previewUrl: null,
      isAnalyzing: false,
      analysisError: null,
      notABike: false,
      isLocating: false,
      locationError: null,
      coordinates: null,
      // The names of the fields the photo filled, for the "from photo" marks.
      fromPhoto: [],
      copyNotice: null,
      // The part-by-part check behind the conditions, or null.
      partCheck: null,

      ...EMPTY_REPORT,
    };
    // Each photo gets a new id. A result for an older photo is dropped.
    this.photoId = 0;
  }

  componentDidMount() {
    this.mounted = true;
  }

  componentWillUnmount() {
    this.mounted = false;
    if (this.state.previewUrl) {
      URL.revokeObjectURL(this.state.previewUrl);
    }
  }

  // Fill each field the user has not typed in yet. A user edit always wins
  // over a result that arrives later.
  fillFromPhoto = (photoId, fields) => {
    if (!this.mounted || photoId !== this.photoId) {
      return;
    }
    this.setState(state => {
      const update = {};
      Object.entries(fields).forEach(([name, value]) => {
        if (!isEmpty(value) && isEmpty(state[name])) {
          update[name] = value;
        }
      });
      return {
        ...update,
        fromPhoto: [...new Set([...state.fromPhoto, ...Object.keys(update)])],
      };
    });
  };

  handleChange = event => {
    const { name, value, type, checked } = event.target;
    this.setState(state => ({
      [name]: type === 'checkbox' ? checked : value,
      fromPhoto: state.fromPhoto.filter(field => field !== name),
      copyNotice: null,
    }));
  };

  handleRecurringChange = event => {
    this.setState({ recurring: event.target.value === 'true' });
  };

  handleConditionChange = event => {
    const { value, checked } = event.target;
    this.setState(state => ({
      conditions: CONDITIONS.map(({ key }) => key).filter(key =>
        key === value ? checked : state.conditions.includes(key),
      ),
      fromPhoto: state.fromPhoto.filter(field => field !== 'conditions'),
      copyNotice: null,
    }));
  };

  handleLogIn = async event => {
    event.preventDefault();
    this.setState({ isLoggingIn: true, loginError: null });
    try {
      await axios.post('/api/logIn', {
        email: this.state.email,
        password: this.state.password,
      });
      if (!this.mounted) {
        return;
      }
      this.setState({ loggedIn: true, isLoggingIn: false, password: '' });
      // A photo the server turned away for want of a login is read now.
      if (this.state.photoFile && this.state.analysisError) {
        this.analyzePhoto(this.photoId, this.state.photoFile);
      }
    } catch (error) {
      if (this.mounted) {
        this.setState({ isLoggingIn: false, loginError: errorMessage(error) });
      }
    }
  };

  handlePhotoInput = event => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      this.setState({ analysisError: 'The photo must be under 20 MB.' });
      return;
    }

    this.photoId += 1;
    const { photoId } = this;
    if (this.state.previewUrl) {
      URL.revokeObjectURL(this.state.previewUrl);
    }
    this.setState({
      ...EMPTY_REPORT,
      photoFile: file,
      previewUrl: URL.createObjectURL(file),
      analysisError: null,
      notABike: false,
      locationError: null,
      coordinates: null,
      fromPhoto: [],
      copyNotice: null,
      partCheck: null,
    });

    this.readMetadata(photoId, file);
    this.analyzePhoto(photoId, file);
  };

  // The date and the GPS position come from the photo's EXIF data, in the
  // browser. The server gets the photo without them.
  readMetadata = async (photoId, file) => {
    const [parsed, gps] = await Promise.all([
      exifr.parse(file, ['DateTimeOriginal', 'CreateDate']).catch(() => null),
      exifr.gps(file).catch(() => null),
    ]);

    const taken = parsed?.DateTimeOriginal || parsed?.CreateDate;
    if (taken instanceof Date && !Number.isNaN(taken.valueOf())) {
      this.fillFromPhoto(photoId, { dateObserved: toDateTimeLocal(taken) });
    }

    if (
      !gps ||
      !Number.isFinite(gps.latitude) ||
      !Number.isFinite(gps.longitude)
    ) {
      if (this.mounted && photoId === this.photoId) {
        this.setState({
          locationError:
            'The photo has no location. Type the address of the bike.',
        });
      }
      return;
    }

    this.setState({
      coordinates: { latitude: gps.latitude, longitude: gps.longitude },
      isLocating: true,
    });
    try {
      const { data } = await axios.post('/api/geosearch', {
        lat: gps.latitude,
        long: gps.longitude,
      });
      const feature = selectGeosearchFeature(data.features || []);
      const address = feature
        ? formatGeosearchAddress(feature.properties || {})
        : '';
      if (!this.mounted || photoId !== this.photoId) {
        return;
      }
      this.setState({
        isLocating: false,
        locationError: address
          ? null
          : 'No street address was found at the photo location. Type the address of the bike.',
      });
      this.fillFromPhoto(photoId, { address });
    } catch (error) {
      console.error({ feature: 'abandoned-bikes', error });
      if (this.mounted && photoId === this.photoId) {
        this.setState({
          isLocating: false,
          locationError:
            'The address lookup failed. Type the address of the bike.',
        });
      }
    }
  };

  analyzePhoto = async (photoId, file) => {
    this.setState({ isAnalyzing: true, analysisError: null });
    try {
      const form = new FormData();
      form.append('photo', file);
      const { data } = await axios.post('/api/abandoned-bikes/analyze', form);
      if (!this.mounted || photoId !== this.photoId) {
        return;
      }
      this.setState({
        isAnalyzing: false,
        notABike: !data.isBike,
        partCheck: data.isBike
          ? {
              targetBike: data.targetBike,
              otherBikesVisible: data.otherBikesVisible,
              parts: data.parts,
            }
          : null,
      });
      if (data.isBike) {
        this.fillFromPhoto(photoId, {
          description: data.description,
          bikeLocation: data.bikeLocation || '',
          chainedTo: data.chainedTo || '',
          conditions: data.conditions,
          colorBrand: data.colorBrand,
        });
      }
    } catch (error) {
      if (!this.mounted || photoId !== this.photoId) {
        return;
      }
      const loggedOut = error?.response?.status === 401;
      this.setState(state => ({
        isAnalyzing: false,
        loggedIn: !loggedOut && state.loggedIn,
        analysisError: loggedOut
          ? 'Log in to have the photo read.'
          : errorMessage(error),
      }));
    }
  };

  handleCopy = async () => {
    const text = reportText(this.state);
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ copyNotice: 'Copied. Paste each line into 311.' });
    } catch {
      // Some browsers block the clipboard. The text box below holds the same
      // text, selected, so the user can copy it by hand.
      this.summaryRef?.select();
      this.setState({ copyNotice: 'Select the text below and copy it.' });
    }
  };

  handleSummaryRef = element => {
    this.summaryRef = element;
  };

  fromPhotoMark = name =>
    this.state.fromPhoto.includes(name) ? (
      <span className={s.provenance}> (from photo)</span>
    ) : null;

  renderLogin = () => (
    <section className={s.card}>
      <h2>Log in to read the photo</h2>
      <p className={s.hint}>
        The photo analysis is for Reported users. You can still fill in the form
        by hand.
      </p>
      <form onSubmit={this.handleLogIn}>
        <div className={s.field}>
          <label htmlFor="bikes-email">
            Email
            <input
              id="bikes-email"
              name="email"
              type="email"
              autoComplete="email"
              value={this.state.email}
              onChange={this.handleChange}
              required
            />
          </label>
        </div>
        <div className={s.field}>
          <label htmlFor="bikes-password">
            Password
            <input
              id="bikes-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={this.state.password}
              onChange={this.handleChange}
              required
            />
          </label>
        </div>
        <button
          className={s.button}
          type="submit"
          disabled={this.state.isLoggingIn}
        >
          {this.state.isLoggingIn ? 'Logging in…' : 'Log in'}
        </button>
        {this.state.loginError && (
          <p className={s.error} role="alert">
            {this.state.loginError}
          </p>
        )}
      </form>
      <p className={s['login-links']}>
        New to Reported?{' '}
        <a href="/">
          Create an account or reset your password on the home page.
        </a>
      </p>
    </section>
  );

  renderPhoto = () => {
    const { previewUrl, isAnalyzing, analysisError, notABike, photoFile } =
      this.state;
    return (
      <section className={s.card}>
        <h2>1. Add a photo of the bike</h2>
        <p className={s.hint}>
          Take the photo with location services on. The date, time, and address
          come from the photo, and the bike details come from what the photo
          shows.
        </p>
        <input
          className={s['photo-input']}
          type="file"
          accept="image/*"
          onChange={this.handlePhotoInput}
          aria-label="Photo of the bike"
        />
        {previewUrl && (
          <img
            className={s.preview}
            src={previewUrl}
            alt={photoFile ? `Selected photo ${photoFile.name}` : ''}
          />
        )}
        {isAnalyzing && (
          <p className={s.notice} role="status">
            <span className={s.spinner} aria-hidden="true" />
            Reading the photo…
          </p>
        )}
        {notABike && (
          <p className={s.warning} role="alert">
            No bike was found in this photo. Fill in the form by hand, or try a
            closer photo.
          </p>
        )}
        {analysisError && (
          <p className={s.error} role="alert">
            {analysisError}
          </p>
        )}
      </section>
    );
  };

  // What the photo analysis saw, part by part. The conditions above come
  // from these results, so the user can check each one against the photo.
  renderPartCheck = () => {
    const { partCheck } = this.state;
    if (!partCheck) {
      return null;
    }
    const statusLabel = key =>
      PART_STATUSES.find(status => status.key === key)?.label || key;
    return (
      <div className={s['part-check']}>
        <p className={s.hint}>
          Part check from the photo
          {partCheck.targetBike ? ` (${partCheck.targetBike})` : ''}:
        </p>
        {partCheck.otherBikesVisible && (
          <p className={s.hint}>
            Other bikes show in the photo. Only the bike named above was
            checked.
          </p>
        )}
        <ul>
          {PARTS.map(({ key, label }) => {
            const part = partCheck.parts?.[key];
            if (!part) {
              return null;
            }
            return (
              <li key={key} className={PART_STATUS_CLASSES[part.status]}>
                {label}: {statusLabel(part.status)}
                {part.rusted ? ', rusted' : ''}
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  renderForm = () => {
    const {
      dateObserved,
      description,
      recurring,
      bikeLocation,
      chainedTo,
      conditions,
      colorBrand,
      address,
      isLocating,
      locationError,
      coordinates,
    } = this.state;

    return (
      <section className={s.card}>
        <h2>2. Check the report</h2>
        <p className={s.hint}>
          These are the fields of the 311 form. Correct anything the photo got
          wrong.
        </p>

        <fieldset className={s.section}>
          <legend>What</legend>

          <div className={s.field}>
            <label htmlFor="bikes-date">
              <span>
                Date/Time Observed{this.fromPhotoMark('dateObserved')}
              </span>
              <input
                id="bikes-date"
                name="dateObserved"
                type="datetime-local"
                value={dateObserved}
                onChange={this.handleChange}
              />
            </label>
          </div>

          <div className={s.field}>
            <label htmlFor="bikes-description">
              <span>
                Description (required){this.fromPhotoMark('description')}
              </span>
              <textarea
                id="bikes-description"
                name="description"
                rows={4}
                maxLength={MAX_DESCRIPTION_LENGTH}
                value={description}
                onChange={this.handleChange}
              />
            </label>
            <span className={s.hint}>
              {MAX_DESCRIPTION_LENGTH - description.length} characters remain
            </span>
          </div>

          <div className={s.field}>
            <span className={s['field-label']}>
              Is this a recurring problem?
            </span>
            <div className={s.choices}>
              <label htmlFor="bikes-recurring-no">
                <input
                  id="bikes-recurring-no"
                  type="radio"
                  className={s.check}
                  name="recurring"
                  value="false"
                  checked={!recurring}
                  onChange={this.handleRecurringChange}
                />{' '}
                No/Unknown
              </label>
              <label htmlFor="bikes-recurring-yes">
                <input
                  id="bikes-recurring-yes"
                  type="radio"
                  className={s.check}
                  name="recurring"
                  value="true"
                  checked={recurring}
                  onChange={this.handleRecurringChange}
                />{' '}
                Yes
              </label>
            </div>
          </div>

          <div className={s.field}>
            <label htmlFor="bikes-location">
              <span>
                Bike Location (required){this.fromPhotoMark('bikeLocation')}
              </span>
              <select
                id="bikes-location"
                name="bikeLocation"
                value={bikeLocation}
                onChange={this.handleChange}
              >
                <option value="">Choose one</option>
                {BIKE_LOCATIONS.map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={s.field}>
            <label htmlFor="bikes-chained-to">
              <span>
                Bike Chained to (required){this.fromPhotoMark('chainedTo')}
              </span>
              <select
                id="bikes-chained-to"
                name="chainedTo"
                value={chainedTo}
                onChange={this.handleChange}
              >
                <option value="">Choose one</option>
                {CHAINED_TO.map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className={s.field}>
            <span className={s['field-label']}>
              Derelict Bike Conditions (required)
              {this.fromPhotoMark('conditions')}
            </span>
            <div className={s.conditions}>
              {CONDITIONS.map(({ key, label, hint }) => (
                <label key={key} htmlFor={`bikes-condition-${key}`}>
                  <input
                    id={`bikes-condition-${key}`}
                    type="checkbox"
                    className={s.check}
                    value={key}
                    checked={conditions.includes(key)}
                    onChange={this.handleConditionChange}
                  />
                  <span>
                    {label}
                    <span className={s['condition-hint']}>{hint}</span>
                  </span>
                </label>
              ))}
            </div>
            {this.renderPartCheck()}
            {conditions.length < MIN_CONDITIONS && (
              <span className={s.warning}>
                The City removes a bike only when it matches two or more
                conditions.
              </span>
            )}
          </div>

          <div className={s.field}>
            <label htmlFor="bikes-color-brand">
              <span>
                Color/Brand (required){this.fromPhotoMark('colorBrand')}
              </span>
              <input
                id="bikes-color-brand"
                name="colorBrand"
                type="text"
                maxLength={MAX_COLOR_BRAND_LENGTH}
                value={colorBrand}
                onChange={this.handleChange}
              />
            </label>
          </div>
        </fieldset>

        <fieldset className={s.section}>
          <legend>Where</legend>
          <div className={s.field}>
            <label htmlFor="bikes-address">
              <span>Address{this.fromPhotoMark('address')}</span>
              <input
                id="bikes-address"
                name="address"
                type="text"
                autoComplete="off"
                value={address}
                onChange={this.handleChange}
              />
            </label>
            {isLocating && (
              <span className={s.hint} role="status">
                <span className={s.spinner} aria-hidden="true" />
                Looking up the address…
              </span>
            )}
            {coordinates && (
              <span className={s.hint}>
                Photo location:{' '}
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${coordinates.latitude},${coordinates.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {coordinates.latitude.toFixed(6)},{' '}
                  {coordinates.longitude.toFixed(6)}
                </a>
              </span>
            )}
            {locationError && (
              <span className={s.warning}>{locationError}</span>
            )}
          </div>
        </fieldset>
      </section>
    );
  };

  renderSend = () => {
    const text = reportText(this.state);
    return (
      <section className={s.card}>
        <h2>3. Send it to 311</h2>
        <p className={s.hint}>
          Copy the report, then open the 311 form and enter each value in the
          field with the same name.
        </p>
        <textarea
          ref={this.handleSummaryRef}
          className={s.summary}
          readOnly
          rows={10}
          value={text}
          aria-label="Report text"
        />
        <div className={s.actions}>
          <button className={s.button} type="button" onClick={this.handleCopy}>
            Copy report
          </button>
          <a
            className={s['link-button']}
            href={NYC311_FORM_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open the 311 form
          </a>
        </div>
        {this.state.copyNotice && (
          <p className={s.notice} role="status">
            {this.state.copyNotice}
          </p>
        )}
      </section>
    );
  };

  render() {
    return (
      <div className={s.root}>
        <header className={s.intro}>
          <h1>Report an abandoned bike</h1>
          <p>
            Add a photo of a bike that is chained to public property and left to
            rot. We fill in{' '}
            <a href={NYC311_FORM_URL} target="_blank" rel="noopener noreferrer">
              the NYC311 abandoned bike form
            </a>{' '}
            from the photo, so you can check it and send it to 311. Nothing is
            saved to Reported.
          </p>
        </header>

        {this.props.requireLogin && !this.state.loggedIn && this.renderLogin()}
        {this.renderPhoto()}
        {this.renderForm()}
        {this.renderSend()}

        <CommitFooter commitHash={this.props.commitHash} />
      </div>
    );
  }
}

export default withStyles(s)(AbandonedBikes);
