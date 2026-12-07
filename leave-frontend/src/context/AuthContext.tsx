import React, { createContext, useContext, useEffect, useState } from 'react';
import { authService } from '../services/api';
import type { User, UserRole } from '../types';

interface AuthContextType {
  user: User | null;
  token: string | null;
  role: UserRole | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('cx_leave_token'));
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const fetchProfile = async () => {
    try {
      const profile = await authService.getMe();
      setUser(profile);
      localStorage.setItem('cx_leave_user', JSON.stringify(profile));
    } catch (err) {
      console.error('Failed to load profile:', err);
      logout();
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const handleAuthExpired = () => {
      logout();
    };
    window.addEventListener('cx-auth-expired', handleAuthExpired);
    return () => window.removeEventListener('cx-auth-expired', handleAuthExpired);
  }, []);

  useEffect(() => {
    if (token) {
      fetchProfile();
    } else {
      setIsLoading(false);
    }
  }, [token]);

  const login = async (email: string, password: string) => {
    setIsLoading(true);
    try {
      const data = await authService.login(email, password);
      localStorage.setItem('cx_leave_token', data.access_token);
      if (data.refresh_token) {
        localStorage.setItem('cx_leave_refresh_token', data.refresh_token);
      }
      setToken(data.access_token);
      const profile = await authService.getMe();
      setUser(profile);
      localStorage.setItem('cx_leave_user', JSON.stringify(profile));
    } finally {
      setIsLoading(false);
    }
  };

  const logout = () => {
    localStorage.removeItem('cx_leave_token');
    localStorage.removeItem('cx_leave_refresh_token');
    localStorage.removeItem('cx_leave_user');
    setToken(null);
    setUser(null);
  };

  const refreshUser = async () => {
    if (token) {
      await fetchProfile();
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        role: user?.role || null,
        isAuthenticated: !!token && !!user,
        isLoading,
        login,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
