import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom';
import Home from './pages/Home';
import Dashboard from './pages/Dashboard';
import Logs from './pages/Logs';
import Login from './pages/Login';
import Projects from './pages/Projects';
import ProjectDetail from './pages/ProjectDetail';
import { AuthProvider, RequireAuth, useAuth } from './auth/AuthContext';
import './App.css';
import './pages/Login.css';

function NavBar() {
  const { user, logout } = useAuth();
  return (
    <nav className="navbar">
      <div className="nav-container">
        <Link to="/" className="nav-logo">
          🚀 DeployForge
        </Link>
        {user && (
          <ul className="nav-menu">
            <li className="nav-item">
              <Link to="/" className="nav-link">Home</Link>
            </li>
            <li className="nav-item">
              <Link to="/projects" className="nav-link">Projects</Link>
            </li>
            <li className="nav-item">
              <Link to="/dashboard" className="nav-link">Dashboard</Link>
            </li>
            <li className="nav-item nav-user">
              <span>{user.name || user.email}</span>
              <button onClick={logout}>Log out</button>
            </li>
          </ul>
        )}
      </div>
    </nav>
  );
}

function App() {
  return (
    <Router>
      <AuthProvider>
        <div className="app">
          <NavBar />

          <main className="main-content">
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
              <Route path="/dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
              <Route path="/logs/:id" element={<RequireAuth><Logs /></RequireAuth>} />
              <Route path="/projects" element={<RequireAuth><Projects /></RequireAuth>} />
              <Route path="/projects/:id" element={<RequireAuth><ProjectDetail /></RequireAuth>} />
            </Routes>
          </main>

          <footer className="footer">
            <p>© {new Date().getFullYear()} DeployForge - Built with React & NestJS</p>
          </footer>
        </div>
      </AuthProvider>
    </Router>
  );
}

export default App;
