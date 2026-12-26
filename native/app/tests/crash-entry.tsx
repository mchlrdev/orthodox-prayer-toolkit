/** App.tsx's error boundary around a view that throws the first time (parity 1.13). */
import "../src/platform/install";
import { ErrorBoundary, mount, Text, View } from "nsh";
import { Crash } from "../src/features/Crash";

let broken = true;
function Thrower() {
  if (broken) {
    broken = false;
    throw new Error("kaputt");
  }
  return <Text>wieder da</Text>;
}

mount(() => (
  <View class="flex-1">
    <ErrorBoundary fallback={(error, reset) => <Crash error={error} reset={reset} />}>
      <Thrower />
    </ErrorBoundary>
  </View>
));
