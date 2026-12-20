// Bind the public functions directly, without wrapping hooks or loading another React.
import React from 'react';

export default React;
export const {
  useState, useEffect, useId, useRef, Fragment, createElement, memo, useCallback,
  useEffectEvent, useImperativeHandle, useMemo, useLayoutEffect, Suspense,
} = React;
