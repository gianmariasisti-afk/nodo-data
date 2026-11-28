#!/bin/bash
# Runs the nodo simulator tour: injects simtour.js into the test copy, relaunches the app with its console, and
# takes a screenshot on every TOUR line. tools/sim/tour.sh <light|dark>
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
D=63D75168-D233-4DFC-91E9-4DEA73A3B398; M=$1; S=~/Developer/nodo-sim; mkdir -p $S/shots
APP=$S/dd/Build/Products/Debug-iphonesimulator/App.app
cp ~/Developer/nodo-data/tools/sim/simtour.js $APP/public/simtour.js
grep -q simtour.js $APP/public/index.html || sed -i '' 's#<script src="native.js"></script>#<script src="native.js"></script>\n<script src="simtour.js"></script>#' $APP/public/index.html
xcrun simctl ui $D appearance $M
xcrun simctl uninstall $D eu.getnodo.app; xcrun simctl install $D $APP
: > $S/tour-$M.log
xcrun simctl launch --console-pty --terminate-running-process $D eu.getnodo.app 2>&1 | while IFS= read -r line; do
  echo "$line" >> $S/tour-$M.log
  case "$line" in
    *TOUR:END*) pkill -f "simctl launch --console-pty"; break ;;
    *TOUR:*) t=$(echo "$line" | sed 's/.*TOUR:\([0-9]*\):\([a-z0-9-]*\).*/\1-\2/'); xcrun simctl io $D screenshot --type=jpeg $S/shots/$M-$t.jpg >/dev/null 2>&1 ;;
  esac
done
pkill -f "simctl launch --console-pty" 2>/dev/null
echo DONE >> $S/tour-$M.log
