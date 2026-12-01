import { BrowserRouter, Route, Routes } from "react-router-dom";
import { I18nProvider } from "./i18n.jsx";
import Layout from "./components/Layout.jsx";
import ExplorerPage from "./pages/ExplorerPage.jsx";
import DestinationPage from "./pages/DestinationPage.jsx";
import PassPage from "./pages/PassPage.jsx";
import { LegalPage, NotFoundPage } from "./pages/StaticPages.jsx";

export default function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<ExplorerPage />} />
            <Route path="/destinations/:slug" element={<DestinationPage />} />
            <Route path="/pass/:id" element={<PassPage />} />
            <Route path="/mentions-legales" element={<LegalPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </I18nProvider>
  );
}
