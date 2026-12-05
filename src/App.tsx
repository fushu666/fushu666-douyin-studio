import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import { ToastProvider } from './components/UI';
import Overview from './pages/Overview';
import Works from './pages/Works';
import Comments from './pages/Comments';
import Harvest from './pages/Harvest';
import Publish from './pages/Publish';
import SearchPage from './pages/Search';
import Analysis from './pages/Analysis';
import History from './pages/History';
import Profile from './pages/Profile';
import Avatar from './pages/Avatar';
import Console from './pages/Console';
import SettingsPage from './pages/Settings';

export default function App() {
  return (
    <ToastProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/overview" replace />} />
          <Route path="/overview" element={<Overview />} />
          <Route path="/works" element={<Works />} />
          <Route path="/comments" element={<Comments />} />
          <Route path="/harvest" element={<Harvest />} />
          <Route path="/publish" element={<Publish />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/analysis" element={<Analysis />} />
          <Route path="/history" element={<History />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/avatar" element={<Avatar />} />
          <Route path="/console" element={<Console />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Route>
      </Routes>
    </ToastProvider>
  );
}
