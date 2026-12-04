//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

import { createApp } from "vue";
import { pinia } from "./stores/workbench.js";
import "primeicons/primeicons.css";
import "./styles.css";
import App from "./App.vue";

createApp(App).use(pinia).mount("#app");
